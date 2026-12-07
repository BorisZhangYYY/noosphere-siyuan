/** 思源模型以稳定 ID 关联；鉴权仅在请求时使用，不进入插件配置。 */
import type { Settings } from "../types";
import { modelEndpoint } from "./endpoint";
import { headers } from "./provider-headers";
import { NetworkDisconnectedError, ProxyTimeoutError, RequestCancelledError, type ProxyResponse, proxyRequest } from "../siyuan/api";
import { ServiceResponseError } from "../siyuan/errors";

export type LinkedModelId = `siyuan_${string}`;

export interface LinkedModel {
  id: LinkedModelId;
  providerId: string;
  modelId: string;
  providerLabel: string;
  label: string;
  modelVisionCapable: boolean;
}
export type ModelChoice = Settings["activeProvider"] | LinkedModelId;
export interface RuntimeModel extends Settings { inheritedHeaders?: Record<string, string> }
interface HostModel { id?: string; name?: string; enabled?: boolean; displayName?: string }
interface HostProvider {
  id?: string; displayName?: string; enabled?: boolean; models?: HostModel[];
  baseURL?: string; apiKey?: string; headers?: Record<string, unknown>; protocol?: string; authType?: string;
}
export interface SiyuanCandidate { ref: LinkedModel; reason?: string; format?: Settings["modelFormat"] }
const HOST_ID = /^[a-zA-Z0-9-]{1,100}$/;
const linkId = (providerId: string, modelId: string): LinkedModelId => `siyuan_${providerId}_${modelId}`;
const formats: Readonly<Record<string, Settings["modelFormat"] | undefined>> = Object.freeze(Object.assign(Object.create(null), {
  openai: "openai_chat", "openai-responses": "openai_responses", "anthropic-messages": "anthropic",
}));
const label = (value: unknown, fallback: string): string => typeof value === "string" && value.trim() ? value.trim().slice(0, 200) : fallback;
const blockHeader = /^(?:host|connection|proxy-.*|content-.*|transfer-encoding|trailer|te|upgrade|keep-alive|expect|cookie2?|forwarded|x-forwarded-.*)$/i;

function hostProviders(): HostProvider[] {
  const host = typeof window !== "undefined" ? window as unknown as { siyuan?: { config?: { ai?: { providers?: unknown } } } } : undefined;
  const providers = host?.siyuan?.config?.ai?.providers;
  return Array.isArray(providers) ? providers : [];
}

function providerRoute(provider: HostProvider): { format?: Settings["modelFormat"]; reason?: string; url?: URL; extra?: Record<string, string> } {
  if (provider.authType === "chatgpt") return { reason: "ChatGPT 登录授权不可导入，请改用 OpenAI API Key" };
  if (provider.authType) return { reason: "暂不支持此鉴权方式" };
  const format = formats[provider.protocol || "openai"];
  if (!format) return { reason: "暂不支持此接口协议" };
  let url: URL;
  try { url = new URL(provider.baseURL || ""); }
  catch { return { reason: "思源中的供应商地址无效" }; }
  if (!(["https:", "http:"].includes(url.protocol)) || url.username || url.password || url.hash || url.search) return { reason: "暂不支持带查询参数或内嵌凭据的供应商地址" };
  const extra: Record<string, string> = Object.create(null);
  if (provider.headers) for (const [key, value] of Object.entries(provider.headers)) {
    if (typeof value !== "string" || !/^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(key) || blockHeader.test(key) || /[\r\n\0]|\{\{/.test(value)) return { reason: "暂不支持此供应商的自定义鉴权或请求头" };
    extra[key.toLowerCase()] = value;
  }
  if (typeof provider.apiKey === "string" && /[\r\n\0]|\{\{|^\*+$/.test(provider.apiKey)) return { reason: "暂不支持此供应商的密钥格式" };
  if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && (provider.apiKey || Object.keys(extra).length)) {
    return { reason: "带鉴权的供应商请使用 HTTPS" };
  }
  return { format, url, extra };
}

/** 列表只投影展示信息和兼容性，不返回连接数据。 */
export function siyuanModelCandidates(): SiyuanCandidate[] {
  return hostProviders().flatMap(provider => {
    if (!provider?.enabled || typeof provider.id !== "string" || !HOST_ID.test(provider.id) || !Array.isArray(provider.models)) return [];
    const providerId = provider.id;
    const { format, reason } = providerRoute(provider);
    return provider.models.flatMap(model => {
      if (!model?.enabled || typeof model.id !== "string" || !HOST_ID.test(model.id) || typeof model.name !== "string" || !model.name.trim()) return [];
      return [{ ref: { id: linkId(providerId, model.id), providerId, modelId: model.id, providerLabel: label(provider.displayName, "思源供应商"), label: label(model.displayName, model.name), modelVisionCapable: false }, format, reason }];
    });
  });
}

/** 从旧设置或磁盘只恢复允许字段，拒绝把完整宿主对象带回写盘路径。 */
export function restoreLinkedModels(value: unknown, selectedImageModel?: ModelChoice | ""): LinkedModel[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap(item => {
    if (!item || typeof item.providerId !== "string" || !HOST_ID.test(item.providerId) || typeof item.modelId !== "string" || !HOST_ID.test(item.modelId)) return [];
    const id = linkId(item.providerId, item.modelId);
    if (seen.has(id)) return [];
    seen.add(id);
    return [{ id, providerId: item.providerId, modelId: item.modelId, providerLabel: label(item.providerLabel, "思源供应商"), label: label(item.label, "思源模型"),
      // 旧版已选为图片模型视为用户授权；新版本明确取消勾选则不回退。
      modelVisionCapable: typeof item.modelVisionCapable === "boolean" ? item.modelVisionCapable : id === selectedImageModel }];
  });
}

export function isLinkedModel(value: string): value is LinkedModelId { return value.startsWith("siyuan_"); }

/** 关联路径实时读取宿主配置，不保存连接资料。 */
function linkedConnection(ref: LinkedModel): { modelName: string; modelFormat: Settings["modelFormat"]; modelBaseUrl: string; modelKey: string; extra: Record<string, string> } {
  const provider = hostProviders().find(item => item?.enabled && item.id === ref.providerId);
  const model = Array.isArray(provider?.models) ? provider.models.find(item => item?.enabled && item.id === ref.modelId) : undefined;
  if (!provider || !model || typeof model.name !== "string" || !model.name.trim()) throw new Error("关联的思源模型已停用或不存在，请到设置重新选择");
  const { format, reason, url, extra } = providerRoute(provider);
  if (!format || !url || !extra) throw new Error(reason || "思源模型配置不可用");
  return { modelName: model.name, modelFormat: format, modelBaseUrl: url.href,
    modelKey: typeof provider.apiKey === "string" ? provider.apiKey : "", extra };
}

export function resolveLinkedModel(settings: Settings, ref: LinkedModel): RuntimeModel {
  const { extra, ...profile } = linkedConnection(ref);
  const merged: RuntimeModel = { ...settings, ...profile, modelVisionCapable: ref.modelVisionCapable };
  // 清除手动供应商身份的协议特例；思源连接按实际模型/地址识别。
  merged.activeProvider = "custom";
  merged.inheritedHeaders = { ...Object.fromEntries(Object.entries(headers(merged)).filter(([key]) => profile.modelKey || !/^(?:authorization|x-api-key|x-goog-api-key)$/i.test(key))), ...Object.fromEntries(Object.entries(extra).map(([key, value]) => [key === "authorization" ? "Authorization" : key, value])) };
  return merged;
}

/** 选择与连接分开：浏览设置与导入不修改文章的实际文字模型。 */
export function resolveTextModel(settings: Settings): RuntimeModel {
  const id = settings.textModel;
  if (id === "none") throw new Error("请在设置中选择文字审阅模型");
  if (!id) return settings;
  if (isLinkedModel(id)) {
    const ref = settings.linkedModels.find(item => item.id === id);
    if (!ref) throw new Error("思源文字模型关联已失效，请到设置重新选择");
    return resolveLinkedModel(settings, ref);
  }
  const profile = settings.modelProfiles[id];
  if (profile) return { ...settings, ...profile, activeProvider: id };
  if (id === settings.activeProvider) return settings;
  throw new Error("文字审阅模型未配置，请到设置重新选择");
}

export function requestEndpoint(settings: RuntimeModel, suffix: string): string {
  if (!settings.inheritedHeaders) return modelEndpoint(settings.modelBaseUrl, suffix, settings.modelFormat);
  const endpoint = new URL(settings.modelBaseUrl);
  const base = endpoint.pathname.replace(/\/+$/, "");
  const version = settings.modelFormat === "anthropic" && !base.endsWith("/v1") ? "/v1" : "";
  if (!base.endsWith(suffix)) endpoint.pathname = base + version + suffix;
  return endpoint.href;
}

export function assertModelConfigured(settings: RuntimeModel): void {
  if (!settings.modelName.trim() || (!settings.inheritedHeaders && !settings.modelKey.trim())) throw new Error("请配置模型 API Key 和模型名称");
}

/** 关联请求不把鉴权编码进 URL，不跟随跳转；服务商的错误正文也不进入 UI。 */
export async function requestModel(settings: RuntimeModel, endpoint: string, payload: unknown, timeoutMs: number, signal?: AbortSignal, onSlowResponse?: () => void): Promise<ProxyResponse> {
  const auth = settings.inheritedHeaders ?? headers(settings);
  try { return await proxyRequest(endpoint, "POST", auth, payload, "text", timeoutMs, signal, onSlowResponse, settings.inheritedHeaders ? false : undefined); }
  catch (error) {
    if (!settings.inheritedHeaders || error instanceof RequestCancelledError || error instanceof ProxyTimeoutError || error instanceof NetworkDisconnectedError) throw error;
    const code = error instanceof ServiceResponseError && typeof error.code === "number" ? error.code : "SIYUAN_MODEL";
    const unsupported = explicitImageRejection(error);
    throw new ServiceResponseError(unsupported ? "IMAGE_INPUT_UNSUPPORTED" : code, unsupported ? "该模型明确拒绝图片输入" : `思源关联模型请求失败${typeof code === "number" ? `（${code}）` : ""}，请检查思源中的供应商配置`);
  }
}

function explicitImageRejection(error: unknown): boolean {
  if (!(error instanceof ServiceResponseError)) return false;
  if ([401, 403, 408, 429].includes(Number(error.code)) || Number(error.code) >= 500) return false;
  return /(?:image_input_unsupported|unsupported_image_input|model_not_vision_capable)/i.test(String(error.code)) ||
    /(?:does not support (?:image inputs?|images|vision)|(?:image inputs?|images) (?:are|is) not supported (?:by|for) (?:this|the) model|model[^.]{0,40}不支持(?:图片|图像)输入)/i.test(error.message);
}
