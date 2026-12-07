import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../src/types";
import { siyuanModelCandidates, resolveTextModel } from "../src/review/siyuan-models";
import { requestShortText } from "../src/review/short-request";
import { imageReviewSettings, reviewImages } from "../src/review/images";
import { presetProfile, restoreProviders } from "../src/review/providers";

const model = { id: "20261203000001-abcdefg", name: "fixture-vision", displayName: "示例模型", enabled: true };
const provider = { id: "20261203000000-abcdefg", displayName: "示例供应商", enabled: true, protocol: "openai", baseURL: "https://example.test/gateway/compatible", apiKey: "fixture-only", models: [model] };
const host = (providers: unknown[]) => vi.stubGlobal("window", { siyuan: { config: { ai: { providers } } } });
afterEach(() => vi.unstubAllGlobals());

describe("思源模型关联", () => {
  it("只导入信息，不复制鉴权；实际请求使用最新思源配置且拒绝重定向", async () => {
    host([provider]);
    const [{ ref }] = siyuanModelCandidates();
    expect(ref).toMatchObject({ providerId: provider.id, modelId: model.id, label: model.displayName });
    expect(JSON.stringify(ref)).not.toContain(provider.apiKey);
    host([{ ...provider, apiKey: "rotated-fixture" }]);
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      expect(JSON.parse(String(init.body))).toMatchObject({ url: `${provider.baseURL}/chat/completions`, redirect: false, headers: [{ Authorization: "Bearer rotated-fixture" }], payload: { model: model.name } });
      return Response.json({ code: 0, data: { status: 200, body: JSON.stringify({ choices: [{ message: { content: "verified" } }] }) } });
    });
    vi.stubGlobal("fetch", fetch);
    const settings = { ...DEFAULT_SETTINGS, linkedModels: [ref], textModel: ref.id };
    expect(await requestShortText(settings, "system", "user")).toBe("verified");
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("屏蔽 OAuth 并保留失效引用，不回退到手动模型", () => {
    host([provider]);
    const [{ ref }] = siyuanModelCandidates();
    host([{ ...provider, authType: "chatgpt" }]);
    expect(siyuanModelCandidates()[0].reason).toMatch(/登录授权/);
    expect(() => resolveTextModel({ ...DEFAULT_SETTINGS, linkedModels: [ref], textModel: ref.id })).toThrow(/登录授权/);
    host([{ ...provider, models: [{ ...model, enabled: false }] }]);
    expect(() => resolveTextModel({ ...DEFAULT_SETTINGS, linkedModels: [ref], textModel: ref.id })).toThrow(/停用|不存在/);
  });

  it("思源图片选择只取决于手动标记，连接变更后跟随新配置", () => {
    host([provider]);
    const [{ ref }] = siyuanModelCandidates();
    const settings = { ...DEFAULT_SETTINGS, imageProvider: ref.id, linkedModels: [ref] };
    expect(() => imageReviewSettings(settings)).toThrow(/勾选/);
    ref.modelVisionCapable = true;
    expect(imageReviewSettings(settings)).toMatchObject({ modelName: model.name, modelVisionCapable: true });
    host([{ ...provider, baseURL: "https://changed.example.test" }]);
    expect(imageReviewSettings(settings).modelBaseUrl).toBe("https://changed.example.test/");
  });

  it("保留旧版已经选中的图片模型，不迁移未选模型的测试记录", () => {
    host([provider]);
    const [{ ref }] = siyuanModelCandidates();
    const legacy = { ...ref, modelVisionCapable: undefined, vision: { result: "passed" } };
    const migrated = restoreProviders({ imageProvider: ref.id, linkedModels: [legacy] });
    expect(migrated).toMatchObject({ imageProvider: ref.id, linkedModels: [{ modelVisionCapable: true }] });
    expect(migrated.linkedModels[0]).not.toHaveProperty("vision");
    expect(restoreProviders({ ...migrated, linkedModels: [ref] }).imageProvider).toBe("");
    const manual = { activeProvider: "minimax" as const, imageProvider: "minimax" as const, manualVision: { minimax: { result: "passed" }, kimi_api: { result: "passed" } }, modelProfiles: { minimax: presetProfile("minimax"), kimi_api: presetProfile("kimi_api") } };
    const restored = restoreProviders(manual);
    expect(restored.imageProvider).toBe("minimax");
    expect(restored.modelProfiles.minimax?.modelVisionCapable).toBe(true);
    expect(restored.modelProfiles.kimi_api?.modelVisionCapable).toBe(false);
  });

  it("GPT 的 OpenAI API Key 配置可按 Responses 调用，与 ChatGPT 登录授权不同", async () => {
    host([{ ...provider, baseURL: "https://api.openai.com/v1", protocol: "openai-responses", models: [{ ...model, name: "gpt-fixture" }] }]);
    const [{ ref, reason }] = siyuanModelCandidates();
    expect(reason).toBeUndefined();
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      expect(JSON.parse(String(init.body))).toMatchObject({ url: "https://api.openai.com/v1/responses", redirect: false, headers: [{ Authorization: "Bearer fixture-only" }], payload: { model: "gpt-fixture" } });
      return Response.json({ code: 0, data: { status: 200, body: JSON.stringify({ output_text: "fixture-ok" }) } });
    });
    vi.stubGlobal("fetch", fetch);
    expect(await requestShortText({ ...DEFAULT_SETTINGS, textModel: ref.id, linkedModels: [ref] }, "system", "user")).toBe("fixture-ok");
  });

  it("正式图片审阅发送图片并使用 MiniMax-M4 的低推理档", async () => {
    const proxy = vi.fn(async (_url: string, options: RequestInit) => {
      const { payload, timeout } = JSON.parse(String(options.body));
      expect(payload).toMatchObject({ model: "MiniMax-M4", reasoning_effort: "low", reasoning_split: true });
      expect(payload.messages.at(-1).content).toContainEqual({ type: "image_url", image_url: { url: expect.stringMatching(/^data:image\/png;base64,/), detail: "low" } });
      expect(timeout).toBe(60000);
      return Response.json({ code: 0, data: { status: 200, body: JSON.stringify({ choices: [{ message: { content: '{"classification":"RELEVANT","description":"示例图片"}' } }] }) } });
    });
    vi.stubGlobal("fetch", mockImageAndProxy(proxy));
    const settings = { ...DEFAULT_SETTINGS, activeProvider: "minimax" as const, modelVisionCapable: true, modelName: "MiniMax-M4", modelKey: "fixture", modelBaseUrl: "https://api.minimaxi.com/v1" };
    expect(await reviewImages(imageArticle, "摘要", imageReviewSettings(settings))).toMatchObject({ reviewed: 1, decisions: [{ description: "示例图片", status: "reviewed" }] });
    expect(proxy).toHaveBeenCalledOnce();
  });

  it("误勾选不支持图片的思源模型时，正式审阅才报告供应商拒绝", async () => {
    host([provider]);
    const [{ ref }] = siyuanModelCandidates();
    ref.modelVisionCapable = true;
    const proxy = vi.fn(async () => Response.json({ code: 0, data: { status: 400, body: JSON.stringify({ error: { message: "This model does not support image input" } }) } }));
    vi.stubGlobal("fetch", mockImageAndProxy(proxy));
    const settings = imageReviewSettings({ ...DEFAULT_SETTINGS, imageProvider: ref.id, linkedModels: [ref] });
    expect(proxy).not.toHaveBeenCalled();
    await expect(reviewImages(imageArticle, "摘要", settings)).rejects.toThrow(/图片模型请求失败.*不支持|图片模型请求失败.*拒绝图片/);
    expect(proxy).toHaveBeenCalledOnce();
  });
});

const imageArticle = { url: "https://example.test/article", title: "示例文章", markdown: "![配图](assets/fixture.png)" };
const mockImageAndProxy = (proxy: (path: string, options: RequestInit) => Promise<Response>) => (path: string, options: RequestInit) =>
  path.includes("/assets/fixture.png") || path === "assets/fixture.png"
    ? Promise.resolve(new Response(new Uint8Array([137, 80, 78, 71]), { headers: { "Content-Type": "image/png" } }))
    : proxy(path, options);
