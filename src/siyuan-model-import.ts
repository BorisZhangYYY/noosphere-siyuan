/** 从当前工作空间选择要关联的模型；不在列表或 HTML 中传递连接配置。 */
import { Dialog } from "siyuan";
import { siyuanModelCandidates, type LinkedModel } from "./review/siyuan-models";

export function openSiyuanModelImport(linked: LinkedModel[], accept: (items: LinkedModel[]) => void, onClose: () => void): Dialog {
  const candidates = siyuanModelCandidates();
  const existing = new Set(linked.map(item => item.id));
  const selected = new Set<string>();
  const dialog = new Dialog({ title: "从思源导入模型", width: `${Math.min(520, window.innerWidth - 32)}px`,
    content: `<div class="noosphere-model-import"><input type="search" class="b3-text-field" placeholder="搜索供应商或模型" aria-label="搜索供应商或模型"><div class="noosphere-model-import__list"></div><div class="noosphere-model-import__footer"><output aria-live="polite"></output><button type="button" class="b3-button b3-button--cancel">取消</button><button type="button" class="b3-button b3-button--outline" data-import-confirm>导入所选</button></div></div>`,
    destroyCallback: onClose });
  const root = dialog.element.querySelector<HTMLElement>(".noosphere-model-import")!;
  const search = root.querySelector<HTMLInputElement>("input")!;
  const list = root.querySelector<HTMLElement>(".noosphere-model-import__list")!;
  const confirm = root.querySelector<HTMLButtonElement>("[data-import-confirm]")!;
  const count = (): void => { root.querySelector("output")!.textContent = `已选 ${selected.size} 项`; confirm.disabled = !selected.size; };
  const render = (): void => {
    const query = search.value.trim().toLowerCase();
    const groups = new Map<string, typeof candidates>();
    for (const item of candidates) {
      const { id, providerId, providerLabel, label } = item.ref;
      if (!`${providerLabel} ${label} ${id}`.toLowerCase().includes(query)) continue;
      const group = groups.get(providerId) || [];
      group.push(item); groups.set(providerId, group);
    }
    list.replaceChildren();
    for (const group of groups.values()) {
      const heading = document.createElement("p");
      heading.className = "noosphere__provider-group"; heading.textContent = group[0].ref.providerLabel; list.append(heading);
      for (const { ref, reason } of group) {
        const label = document.createElement("label");
        const box = document.createElement("input");
        box.type = "checkbox"; box.checked = selected.has(ref.id) || existing.has(ref.id); box.disabled = !!reason || existing.has(ref.id);
        box.addEventListener("change", () => { if (box.checked) selected.add(ref.id); else selected.delete(ref.id); count(); });
        const name = document.createElement("span"); name.textContent = ref.label; label.append(box, name);
        if (box.disabled) { const status = document.createElement("small"); status.textContent = existing.has(ref.id) ? "已导入" : reason || "不可用"; label.append(status); }
        list.append(label);
      }
    }
    if (!groups.size) list.textContent = candidates.length ? "没有匹配的模型" : "未找到已启用的模型，请先在思源设置中配置模型。";
    count();
  };
  search.addEventListener("input", render);
  root.querySelector(".b3-button--cancel")!.addEventListener("click", () => dialog.destroy());
  confirm.addEventListener("click", () => {
    const items = candidates.filter(item => !item.reason && selected.has(item.ref.id)).map(item => item.ref);
    if (!items.length) return;
    dialog.destroy(); accept(items);
  });
  render(); search.focus();
  return dialog;
}
