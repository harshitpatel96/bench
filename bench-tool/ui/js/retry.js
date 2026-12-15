// Retry and rerun of an experiment run (docs/design/retry-rerun.md). Retry and Rerun check the
// run's snapshot with `from` on the server, show the plan in a confirm box, then launch and go to
// the live page; Edit and retry / Edit and rerun open the editor in from mode.
import { api } from "./api.js";
import { html, stampLabel } from "./format.js";
import { defLabel } from "./glossary.js";
import { planText } from "./parts.js";
import { inHref } from "./project.js";
import { t } from "./theme.js";

/** The actions an experiment run offers: none while running; Retry first when a run is not done, else Rerun first. */
export function actionsFor(row) {
  if (row.status === "running") return [];
  return row.retryable ? ["retry", "edit-retry", "rerun"] : ["rerun", "edit-rerun"];
}

const LABEL = {
  retry: () => t("action.retry", "Retry"),
  rerun: () => t("action.rerun", "Rerun"),
  "edit-retry": () => t("action.editRetry", "Edit and retry"),
  "edit-rerun": () => t("action.editRerun", "Edit and rerun"),
};

const DEF = { retry: "retry", rerun: "rerun", "edit-retry": "editRetry", "edit-rerun": "editRerun" };

/** Buttons for `actions` on the run `ref`; the first is the primary one. `small` for table rows. */
export function actionButtons(ref, actions, { small = false } = {}) {
  return html`<span class="actions${small ? " small" : ""}">${actions.map((a, i) => html`<button class="btn${i || small ? " ghost" : ""}${small ? " mini" : ""}" data-retry="${a}" data-ref="${ref}">${defLabel(DEF[a], LABEL[a]())}</button>`)}</span>`;
}

/** The click handler for [data-retry] buttons inside `root`; returns the remover. */
export function installActions(root, ctx) {
  const onClick = async (e) => {
    const b = e.target.closest?.("[data-retry]");
    if (!b) return;
    e.preventDefault();
    const { retry: act, ref } = b.dataset;
    if (act.startsWith("edit-")) return ctx.navigate(inHref(`/run?from=${encodeURIComponent(ref)}&mode=${act.slice(5)}`));
    b.disabled = true;
    try {
      await quick(ctx, ref, act);
    } finally {
      b.disabled = false;
    }
  };
  root.addEventListener("click", onClick);
  return () => root.removeEventListener("click", onClick);
}

/** Retry or Rerun the snapshot as it is: check it with `from`, confirm the plan, launch, go live. */
async function quick(ctx, ref, mode) {
  const box = modal();
  box.show(html`<div class="small muted">${t("runner.checking", "Checking…")}</div>`, null);
  try {
    const e = await api.editable(ref);
    const body = { text: e.text, selectors: e.selectors, include_disabled: e.include_disabled, parallel: e.parallel, from: { ref, mode } };
    const v = await api.validate(body);
    const [exp, ts] = ref.split("/");
    const title = `${mode === "retry" ? t("action.retry", "Retry") : t("action.rerun", "Rerun")} ${exp} ${stampLabel(ts)}`;
    const errs = v.problems.filter((p) => p.severity === "error");
    if (errs.length) {
      // The snapshot does not pass the check as it is (a model gone, nothing to retry): say why and offer the editor.
      const go = await box.show(html`<h3>${title}</h3><div>${errs.map((p) => html`<span class="proof" style="display:block">${p.message}</span>`)}</div>`, [t("phrase.cancel", "Cancel"), t(`action.edit${mode === "retry" ? "Retry" : "Rerun"}`, mode === "retry" ? "Edit and retry" : "Edit and rerun")]);
      if (go) ctx.navigate(inHref(`/run?from=${encodeURIComponent(ref)}&mode=${mode}`));
      return;
    }
    const ok = await box.show(
      html`<h3>${title}</h3><div class="plan">${mode === "retry" ? html`${defLabel("again", `${v.plan.again} ${t("plan.againWord", "again")}`)} · ${defLabel("rejudged", `${v.plan.rejudged} ${t("plan.rejudgedWord", "re-judged")}`)} · ${defLabel("kept", `${v.plan.kept} ${t("plan.keptWord", "kept")}`)}${v.plan.dropped ? html` · ${defLabel("dropped", `${v.plan.dropped} ${t("plan.droppedWord", "dropped")}`)}` : ""}` : planText(mode, v.plan)}</div><div class="small muted">${mode === "retry" ? "into the same folder; the runs that are done stay as they are" : "the same configuration and selection; the original stays as it is"}${v.warnings ? ` · ${v.warnings} warning${v.warnings === 1 ? "" : "s"}` : ""}</div>`,
      [t("phrase.cancel", "Cancel"), `${mode === "retry" ? t("action.retry", "Retry") : t("action.rerun", "Rerun")} ${mode === "retry" ? v.plan.again + v.plan.rejudged : v.plan.total} runs`],
    );
    if (!ok) return;
    const out = await api.launch({ ...body, revision: v.revision });
    ctx.navigate(inHref(`/e/${out.ref}`));
  } catch (err) {
    await box.show(html`<span class="proof" style="display:block">${err.message}</span>`, [t("phrase.close", "Close")]);
  } finally {
    box.close();
  }
}

/** A small in-page confirm box (a native dialog could not show the plan's hover definitions). */
export function modal() {
  const el = document.createElement("div");
  el.className = "modal";
  document.body.append(el);
  let done = null;
  el.addEventListener("click", (e) => {
    const b = e.target.closest("[data-modal]");
    if (b) done?.(b.dataset.modal === "ok");
    else if (e.target === el) done?.(false);
  });
  return {
    /** Shows `body`; with buttons [cancel, ok] resolves true on ok; with one button, on any click. */
    show(body, buttons) {
      el.innerHTML = String(html`<div class="box" role="dialog">${body}${buttons ? html`<div class="row">${buttons.length > 1 ? html`<button class="btn ghost" data-modal="cancel">${buttons[0]}</button><button class="btn" data-modal="ok">${buttons[1]}</button>` : html`<button class="btn" data-modal="cancel">${buttons[0]}</button>`}</div>` : ""}</div>`);
      return new Promise((resolve) => {
        done = resolve;
      });
    },
    close() {
      el.remove();
    },
  };
}
