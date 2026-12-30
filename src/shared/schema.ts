import type {
  ActionCatalog,
  ActionSchema,
  FormFieldRule,
  FormRules,
  FormValidationResult,
  PropSchema,
  QueryCatalog,
  QuerySchema,
  StandardSchemaV1,
} from "./types.ts";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SAFE_URL_RE = /^https?:\/\/[^\s/$.?#].[^\s]*$/i;

export function isStandardSchema(value: unknown): value is StandardSchemaV1 {
  if (!value || typeof value !== "object") return false;
  const std = (value as { "~standard"?: unknown })["~standard"];
  return Boolean(
    std &&
      typeof std === "object" &&
      (std as { version?: unknown }).version === 1 &&
      typeof (std as { validate?: unknown }).validate === "function",
  );
}

/**
 * Adapt any Standard Schema v1 validator (Zod v3.24+/v4, Valibot, ArkType, etc.)
 * into a zero-dependency `PropSchema`.
 */
export function fromStandardSchema<TOutput = unknown>(
  schema: StandardSchemaV1<TOutput>,
  meta: Omit<PropSchema, "kind" | "validate"> & { kind?: PropSchema["kind"] } = {},
): PropSchema {
  return {
    kind: meta.kind ?? "any",
    ...meta,
    validate(value: unknown): string | null {
      const result = schema["~standard"].validate(value);
      if (result && typeof (result as unknown as PromiseLike<unknown>).then === "function") {
        return "async Standard Schema validators are not supported in synchronous prop validation";
      }
      if ("issues" in result && result.issues && result.issues.length > 0) {
        const first = result.issues[0];
        const pathPrefix =
          first.path && first.path.length > 0
            ? `${first.path
                .map((seg) =>
                  typeof seg === "object" && seg && "key" in seg
                    ? String((seg as { key: unknown }).key)
                    : String(seg),
                )
                .join(".")}: `
            : "";
        return `${pathPrefix}${first.message}`;
      }
      return null;
    },
  };
}

export function normalizeSchema(schema: PropSchema | StandardSchemaV1): PropSchema {
  return isStandardSchema(schema) ? fromStandardSchema(schema) : schema;
}

/**
 * Deeply validate a concrete runtime/static value against a `PropSchema`.
 * Returns a list of human-readable error strings (empty array = valid).
 */
export function validatePropValue(
  value: unknown,
  rawSchema: PropSchema | StandardSchemaV1,
  path = "value",
): string[] {
  const schema = normalizeSchema(rawSchema);
  const errors: string[] = [];

  if (value === undefined || value === null) {
    if (schema.required) {
      errors.push(`${path} is required`);
    }
    return errors;
  }

  switch (schema.kind) {
    case "string": {
      if (typeof value !== "string") {
        errors.push(`${path} expected string, got ${describeType(value)}`);
        return errors;
      }
      if (schema.values?.length && !schema.values.includes(value)) {
        errors.push(`${path} must be one of ${schema.values.join(", ")} (got "${value}")`);
      }
      if (schema.minLength !== undefined && value.length < schema.minLength) {
        errors.push(`${path} length must be >= ${schema.minLength}`);
      }
      if (schema.maxLength !== undefined && value.length > schema.maxLength) {
        errors.push(`${path} length must be <= ${schema.maxLength}`);
      }
      if (schema.pattern) {
        try {
          if (!new RegExp(schema.pattern).test(value)) {
            errors.push(`${path} does not match pattern ${schema.pattern}`);
          }
        } catch {
          // ignore malformed schema pattern
        }
      }
      break;
    }
    case "number": {
      if (typeof value !== "number" || Number.isNaN(value)) {
        errors.push(`${path} expected number, got ${describeType(value)}`);
        return errors;
      }
      if (schema.min !== undefined && value < schema.min) {
        errors.push(`${path} must be >= ${schema.min}`);
      }
      if (schema.max !== undefined && value > schema.max) {
        errors.push(`${path} must be <= ${schema.max}`);
      }
      break;
    }
    case "boolean": {
      if (typeof value !== "boolean") {
        errors.push(`${path} expected boolean, got ${describeType(value)}`);
        return errors;
      }
      break;
    }
    case "function": {
      if (typeof value !== "function" && !(value && typeof value === "object" && "__fn" in value)) {
        errors.push(`${path} expected function, got ${describeType(value)}`);
        return errors;
      }
      break;
    }
    case "array": {
      if (!Array.isArray(value)) {
        errors.push(`${path} expected array, got ${describeType(value)}`);
        return errors;
      }
      if (schema.minLength !== undefined && value.length < schema.minLength) {
        errors.push(`${path} must have at least ${schema.minLength} item(s)`);
      }
      if (schema.maxLength !== undefined && value.length > schema.maxLength) {
        errors.push(`${path} must have at most ${schema.maxLength} item(s)`);
      }
      if (schema.items) {
        const limit = Math.min(value.length, 200);
        for (let i = 0; i < limit; i += 1) {
          errors.push(...validatePropValue(value[i], schema.items, `${path}[${i}]`));
          if (errors.length >= 10) break;
        }
      }
      break;
    }
    case "object": {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        errors.push(`${path} expected object, got ${describeType(value)}`);
        return errors;
      }
      if (schema.shape) {
        const record = value as Record<string, unknown>;
        for (const [field, fieldSchema] of Object.entries(schema.shape)) {
          const fieldVal = Object.prototype.hasOwnProperty.call(record, field) ? record[field] : undefined;
          errors.push(...validatePropValue(fieldVal, fieldSchema, `${path}.${field}`));
        }
      }
      break;
    }
    case "union": {
      if (schema.oneOf && schema.oneOf.length > 0) {
        const matched = schema.oneOf.some((branch) => validatePropValue(value, branch, path).length === 0);
        if (!matched) {
          errors.push(`${path} did not match any allowed type (${formatPropSchema(schema)})`);
        }
      }
      break;
    }
    case "any":
      break;
  }

  if (schema.validate && errors.length === 0) {
    const customErr = schema.validate(value);
    if (customErr) errors.push(`${path}: ${customErr}`);
  }

  return errors;
}

/**
 * Format a `PropSchema` into concise TypeScript-like notation for LLM System Prompts.
 */
export function formatPropSchema(rawSchema: PropSchema | StandardSchemaV1): string {
  const schema = normalizeSchema(rawSchema);
  if (schema.values?.length) {
    return schema.values.map((v) => JSON.stringify(v)).join(" | ");
  }
  switch (schema.kind) {
    case "array":
      if (schema.items) {
        const inner = formatPropSchema(schema.items);
        return inner.includes("|") ? `(${inner})[]` : `${inner}[]`;
      }
      return "unknown[]";
    case "object":
      if (schema.shape) {
        const fields = Object.entries(schema.shape)
          .map(([k, v]) => `${k}${v.required ? "" : "?"}: ${formatPropSchema(v)}`)
          .join("; ");
        return `{ ${fields} }`;
      }
      return "Record<string, unknown>";
    case "union":
      if (schema.oneOf?.length) {
        return schema.oneOf.map((b) => formatPropSchema(b)).join(" | ");
      }
      return "unknown";
    default:
      return schema.kind;
  }
}

export function defineAction<TName extends string>(
  name: TName,
  schema: ActionSchema,
): Record<TName, ActionSchema> {
  return { [name]: schema } as Record<TName, ActionSchema>;
}

export function defineActionCatalog(actions: ActionCatalog): ActionCatalog {
  return { ...actions };
}

export function defineQuery<TName extends string>(
  name: TName,
  schema: QuerySchema,
): Record<TName, QuerySchema> {
  return { [name]: schema } as Record<TName, QuerySchema>;
}

export function defineQueryCatalog(queries: QueryCatalog): QueryCatalog {
  return { ...queries };
}

const BUILTIN_SAFE_ACTIONS = new Set(["copy", "issueNewTurn", "openUrl"]);

/**
 * Validate an action call against a declared `ActionCatalog` (allowlist + payload schema).
 * Built-in safe actions (`copy`, `issueNewTurn`, `openUrl`) are allowed unless `allowBuiltins: false`.
 */
export function validateActionPayload(
  catalog: ActionCatalog,
  name: string,
  payload: unknown,
  options: { allowBuiltins?: boolean } = {},
): { ok: true } | { ok: false; error: string } {
  const spec = catalog[name];
  if (!spec) {
    if (options.allowBuiltins !== false && BUILTIN_SAFE_ACTIONS.has(name)) {
      return { ok: true };
    }
    return { ok: false, error: `Action "${name}" is not declared in ActionCatalog` };
  }
  if (!spec.payload) return { ok: true };
  const errs = validatePropValue(payload, spec.payload, `action.${name}.payload`);
  if (errs.length > 0) {
    return { ok: false, error: errs.join("; ") };
  }
  return { ok: true };
}

/**
 * Validate a read-only `useQuery` call against a declared `QueryCatalog` (strict allowlist + param schema).
 */
export function validateQueryParams(
  catalog: QueryCatalog,
  name: string,
  params: unknown,
): { ok: true } | { ok: false; error: string } {
  const spec = catalog[name];
  if (!spec) {
    return { ok: false, error: `Query "${name}" is not declared in QueryCatalog` };
  }
  if (!spec.params) return { ok: true };
  const errs = validatePropValue(params, spec.params, `query.${name}.params`);
  if (errs.length > 0) {
    return { ok: false, error: errs.join("; ") };
  }
  return { ok: true };
}

export function actionCatalogToDocs(
  catalog: ActionCatalog,
): Array<{ name: string; signature: string; description: string }> {
  return Object.entries(catalog).map(([name, spec]) => {
    const payloadType = spec.payload ? formatPropSchema(spec.payload) : "payload?: unknown";
    const signature = spec.signature ?? `GenUI.${name}(${spec.payload ? `payload: ${payloadType}` : ""})`;
    return {
      name: `GenUI.${name}`,
      signature,
      description: spec.description,
    };
  });
}

export function queryCatalogToDocs(
  catalog: QueryCatalog,
): Array<{ name: string; signature: string; description: string; fallbackExample?: unknown }> {
  return Object.entries(catalog).map(([name, spec]) => {
    const paramsType = spec.params ? formatPropSchema(spec.params) : "Record<string, unknown>";
    const signature = `useQuery(${JSON.stringify(name)}, params: ${paramsType}, fallback)`;
    return {
      name,
      signature,
      description: spec.description,
      fallbackExample: spec.fallbackExample,
    };
  });
}

/**
 * Declarative form validation engine (exposed inside sandbox as `GenUI.validate(values, rules)`).
 * Supports `required`, `email`, `url`, `numeric`, `min`, `max`, `minLength`, `maxLength`, `pattern`, `oneOf`.
 */
export function validateFormFields(
  values: Record<string, unknown>,
  rules: FormRules,
  locale: "zh" | "en" = "en",
): FormValidationResult {
  const errors: Record<string, string | undefined> = {};
  let firstError: string | undefined;

  if (!rules || typeof rules !== "object") {
    return { valid: true, errors, firstError };
  }

  for (const [field, rule] of Object.entries(rules)) {
    if (!rule || typeof rule !== "object") continue;
    const rawVal = values && typeof values === "object" ? values[field] : undefined;
    const err = validateSingleField(field, rawVal, rule, locale);
    if (err) {
      errors[field] = err;
      if (!firstError) firstError = err;
    }
  }

  return {
    valid: firstError === undefined,
    errors,
    firstError,
  };
}

function validateSingleField(
  field: string,
  val: unknown,
  rule: FormFieldRule,
  locale: "zh" | "en",
): string | undefined {
  const isZh = locale === "zh";
  const isEmpty =
    val === undefined ||
    val === null ||
    (typeof val === "string" && val.trim().length === 0) ||
    (Array.isArray(val) && val.length === 0) ||
    val === false;

  if (rule.required && isEmpty) {
    return rule.message ?? (isZh ? `${field} 为必填项` : `${field} is required`);
  }
  if (val === undefined || val === null || (typeof val === "string" && val.trim().length === 0)) {
    return undefined;
  }

  if (rule.email) {
    if (typeof val !== "string" || !EMAIL_RE.test(val.trim())) {
      return rule.message ?? (isZh ? "请输入有效的邮箱地址" : `Invalid email address for ${field}`);
    }
  }
  if (rule.url) {
    if (typeof val !== "string" || !SAFE_URL_RE.test(val.trim())) {
      return rule.message ?? (isZh ? "请输入有效的 http(s) 链接" : `Invalid URL for ${field}`);
    }
  }
  if (rule.numeric) {
    const num = typeof val === "number" ? val : Number(val);
    if (!Number.isFinite(num)) {
      return rule.message ?? (isZh ? `${field} 必须为数字` : `${field} must be numeric`);
    }
  }
  if (rule.min !== undefined || rule.max !== undefined) {
    const num = typeof val === "number" ? val : Number(val);
    if (!Number.isFinite(num)) {
      return rule.message ?? (isZh ? `${field} 必须为有效数字` : `${field} must be a valid number`);
    }
    if (rule.min !== undefined && num < rule.min) {
      return rule.message ?? (isZh ? `不能小于 ${rule.min}` : `Must be at least ${rule.min}`);
    }
    if (rule.max !== undefined && num > rule.max) {
      return rule.message ?? (isZh ? `不能大于 ${rule.max}` : `Must be at most ${rule.max}`);
    }
  }
  if (rule.minLength !== undefined) {
    const len = typeof val === "string" || Array.isArray(val) ? val.length : String(val).length;
    if (len < rule.minLength) {
      return rule.message ?? (isZh ? `至少需要 ${rule.minLength} 项/字符` : `Must be at least ${rule.minLength} characters`);
    }
  }
  if (rule.maxLength !== undefined) {
    const len = typeof val === "string" || Array.isArray(val) ? val.length : String(val).length;
    if (len > rule.maxLength) {
      return rule.message ?? (isZh ? `不能超过 ${rule.maxLength} 项/字符` : `Must be at most ${rule.maxLength} characters`);
    }
  }
  if (rule.pattern) {
    if (rule.pattern.length <= 256) {
      try {
        if (!new RegExp(rule.pattern).test(String(val))) {
          return rule.message ?? (isZh ? `${field} 格式不正确` : `${field} format is invalid`);
        }
      } catch {
        // ignore invalid regex
      }
    }
  }
  if (rule.oneOf && rule.oneOf.length > 0) {
    if (!rule.oneOf.includes(val)) {
      return rule.message ?? (isZh ? `${field} 取值不在允许范围内` : `${field} has an unsupported value`);
    }
  }

  return undefined;
}

function describeType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}
