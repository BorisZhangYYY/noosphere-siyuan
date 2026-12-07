/** Contracts shared by the capture, review and writing stages. */
export interface Settings {
  topBarPosition: "left" | "right";
  reviewPerspective: string;
  /** 单次审阅的语言参数，不作为全局设置持久化。 */
  outputLanguage: import("./review/language").OutputLanguage;
  firecrawlKey: string;
  modelBaseUrl: string;
  modelKey: string;
  modelName: string;
  modelFormat: "openai_chat" | "openai_responses" | "anthropic" | "google";
  activeProvider: import("./review/providers").ProviderId;
  customProviders: import("./review/providers").CustomProvider[];
  providerOrder: import("./review/providers").ProviderId[];
  modelProfiles: Partial<Record<import("./review/providers").ProviderId, import("./review/providers").ModelProfile>>;
  /** 空值沿用旧版供应商选择；显式值与当前浏览的配置分离。 */
  textModel: import("./review/siyuan-models").ModelChoice | "" | "none";
  removedBuiltins: import("./review/providers").BuiltinProviderId[];
  linkedModels: import("./review/siyuan-models").LinkedModel[];
  imageProvider: import("./review/siyuan-models").ModelChoice | "";
  imageReview: boolean;
  modelVisionCapable: boolean;
  customPerspectives: ReviewPerspective[];
  targetDocumentId: string;
  /** 分类根目录由设置页统一管理，文章和历史不再覆盖它。 */
  rootDocumentId: string;
  /** 已完成旧草稿分类配置的一次性迁移，避免主动清空后又恢复旧值。 */
  classificationSettingsVersion?: 1;
  /** 手动指定文档保持原有追加语义；自动分类由 AI 选分类后按标题落库。 */
  saveMode: SaveMode;
  /** 开启后，在首次落库的分类文档末尾创建受管目录。 */
  autoCreateIndex: boolean;
}

export type SaveMode = "manual" | "auto";

export interface ReviewPerspective {
  id: string;
  label: string;
  description: string;
  prompt: string;
  template: string;
  sections?: ReviewSection[];
}

export interface ReviewSection {
  id: string;
  heading: string;
  instruction: string;
}

export interface Article {
  url: string;
  title: string;
  markdown: string;
  author?: string;
  publishedAt?: string;
  capturedAt?: string;
  /** 旧文章仅能恢复历史记录时间时单独保存，不作为真实抓取时间。 */
  recordedAt?: string;
}

export const DEFAULT_SETTINGS: Settings = {
  topBarPosition: "right",
  reviewPerspective: "original",
  outputLanguage: "follow_ui",
  firecrawlKey: "",
  modelBaseUrl: "https://api.openai.com/v1",
  modelKey: "",
  modelName: "",
  modelFormat: "openai_chat",
  activeProvider: "custom",
  modelProfiles: {},
  customProviders: [],
  providerOrder: [],
  textModel: "",
  removedBuiltins: [],
  linkedModels: [],
  imageProvider: "",
  imageReview: false,
  modelVisionCapable: false,
  customPerspectives: [],
  targetDocumentId: "",
  rootDocumentId: "",
  classificationSettingsVersion: 1,
  saveMode: "manual",
  autoCreateIndex: false,
};
