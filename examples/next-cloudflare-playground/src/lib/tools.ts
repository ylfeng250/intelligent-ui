export type HostToolDef = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

export type HostToolExecution = {
  label: string;
  summary: string;
  bindAs: string;
  data: unknown;
};

export const HOST_TOOLS: HostToolDef[] = [
  {
    type: "function",
    function: {
      name: "search_products",
      description:
        "仅当用户明确询问具体实物数码商品（如 Sony 耳机、显示器、机械键盘、咖啡机、桌面好物）的实时价格、SKU 或库存时调用。严禁在房贷计算器、SaaS 报价、活动报名表单、露营清单或知识问答中调用。",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "商品关键词，例如 Sony WH-1000XM6 或 桌面好物" },
          mode: {
            type: "string",
            enum: ["single", "shelf"],
            description: "single 返回单品多 SKU 详情；shelf 返回多件桌面好物对比列表",
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_hotels",
      description:
        "查询京都鸭川等热门目的地酒店/旅馆的实时房型价格、评分、退改政策、配图与语音导览资源。",
      parameters: {
        type: "object",
        properties: {
          city: { type: "string", description: "目的地城市，例如 京都" },
        },
        required: ["city"],
      },
    },
  },
];

export function executeHostTool(
  name: string,
  args: Record<string, unknown>,
): HostToolExecution {
  if (name === "search_products") {
    const query = String(args.query ?? "");
    const isShelf = args.mode === "shelf" || /桌面|对比|货架|多款|3件|三件/.test(query);
    if (isShelf) {
      const catalog = [
        {
          id: "monitor",
          name: "StudioView 27U 4K 专业显示器",
          category: "显示设备",
          tag: "编辑精选",
          price: 2699,
          orig: 3199,
          rating: 4.9,
          img: "/mock/monitor-4k.svg",
          highlight: "98% DCI-P3 · 90W Type-C 一线通",
          ship: "顺丰次日达",
        },
        {
          id: "keyboard",
          name: "KeyCraft 75 Pro 三模机械键盘",
          category: "桌面外设",
          tag: "口碑热卖",
          price: 899,
          orig: 1099,
          rating: 4.8,
          img: "/mock/keyboard-75.svg",
          highlight: "CNC 铝坨坨 · Gasket 热插拔",
          ship: "现货当日发",
        },
        {
          id: "coffee",
          name: "Barista Pro 双锅炉意式咖啡机",
          category: "提神好物",
          tag: "高分 4.9",
          price: 2199,
          orig: 2599,
          rating: 4.9,
          img: "/mock/coffee-espresso.svg",
          highlight: "9 Bar PID 控温 · 58mm 商用冲煮头",
          ship: "顺丰包邮",
        },
      ];
      return {
        label: `查询商品货架（${query || "桌面好物"}）`,
        summary: "已返回 3 件精选商品实时价格与本地实拍图",
        bindAs: "catalog",
        data: catalog,
      };
    }

    const product = {
      title: "Sony WH-1000XM6 旗舰头戴降噪耳机",
      merchant: "品牌官方旗舰店 · 顺丰次日达",
      rating: "4.9",
      reviews: 1842,
      listPrice: 2999,
      basePrice: 2499,
      variants: {
        obsidian: {
          name: "曜夜黑",
          sku: "XM6-BLK-01",
          stock: 18,
          delta: 0,
          img: "/mock/headphones-obsidian.svg",
          ship: "今日 18:00 前下单明天送达",
        },
        silver: {
          name: "铂金银",
          sku: "XM6-SLV-02",
          stock: 11,
          delta: 0,
          img: "/mock/headphones-silver.svg",
          ship: "今日 18:00 前下单明天送达",
        },
        sand: {
          name: "暖砂金（限定）",
          sku: "XM6-SND-03",
          stock: 4,
          delta: 100,
          img: "/mock/headphones-sand.svg",
          ship: "限定配色 · 48 小时内顺丰发出",
        },
      },
    };
    return {
      label: `查询实时商品库（${query || "WH-1000XM6"}）`,
      summary: "已获取 3 种配色实时库存、到手价 ¥2,499 与实拍图",
      bindAs: "product",
      data: product,
    };
  }

  if (name === "search_hotels") {
    const city = String(args.city ?? "京都");
    const hotel = {
      name: "鸭川月见町屋温泉旅馆",
      city,
      location: "京都市东山区木屋町通 · 步行至祇园 6 分钟",
      rating: "4.9",
      reviews: 628,
      img: "/mock/hotel-kyoto.svg",
      audioGuide: "/mock/kyoto-guide.wav",
      policy: "入住前 72 小时免费全额取消；72 小时内取消收取首晚 30% 费用，支持免费改期一次。",
      rooms: {
        garden: { name: "庭院大床房", area: "38㎡", rate: 1680, perk: "含公共桧木温泉" },
        river: { name: "鸭川河景双床", area: "46㎡", rate: 2180, perk: "全景露台 · 免费迷你吧" },
        onsen: { name: "露天私汤套房", area: "64㎡", rate: 3280, perk: "独立露天温泉 · 延迟退房" },
      },
    };
    return {
      label: `查询实时房态（${city}）`,
      summary: "已获取 3 种房型实时房价、退改政策与实景图",
      bindAs: "hotel",
      data: hotel,
    };
  }

  return {
    label: `调用工具 ${name}`,
    summary: "已返回结果",
    bindAs: name,
    data: {},
  };
}
