declare module "cloudflare:workers" {
  export interface WorkersAiBinding {
    run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
  }

  export const env: {
    AI?: WorkersAiBinding;
    ASSETS?: { fetch: typeof fetch };
    [key: string]: unknown;
  };
}
