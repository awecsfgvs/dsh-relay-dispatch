# dsh-relay-dispatch

A relay dispatch bar under the composer in [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness): pick ordered **leader** and **worker** model routes across your API relays, and start a conversation on the first one that answers.

中文说明见 [README.zh.md](README.zh.md)。

## What it does

- Reads the live model catalog (`session.modelCatalog`) — the same relays already configured in **Settings → Models**.
- One compact trigger under the input box opens a command-panel overlay: search box, scrollable candidate list, two roles.
- **指挥 / Leader** — the list of stations a new conversation should run on. Picking rows builds an ordered list; the first station that answers wins.
- **执行 / Worker** — the ordered list of stations meant to do the work in a two-model setup (e.g. GPT plans and reviews, DeepSeek implements).
- Picked rows are green with a check mark and a priority number. `↑` `↓` reorder, `✕` removes.
- **Start conversation** walks the leader list in order, tries `session.create` + `session.selectModel` on each, and opens the first session that takes the model.
- **Fallback order**: when nothing in your list answers, the last resort is the **deployment default model** (`modelCatalog.default`) — it is only used after every station you picked has failed.
- **Copy stations.json** gives you the two arrays as JSON, ready to paste into a workflow template's route lists.

Configuration lives in `localStorage` (`relay-dispatch.config.v3`). Nothing is written into the DSH profile.

## Install

```sh
dsh plugin --profile web add dsh-relay-dispatch
```

Or from this repository directly:

```sh
dsh plugin --profile web add github:awecsfgvs/dsh-relay-dispatch
```

Then open any conversation — the bar appears just under the input box. A restart is required after installation because bundle patches are parsed at startup.

## Two-model routing

The bar handles the session side (which station a conversation runs on). For "one model plans, another executes, the first reviews", pair it with a `workflow` script — that is DSH's built-in orchestration tool, and `agent(prompt, { provider, model })` inside it can address any registered relay without touching this plugin:

```js
const LEADERS = [{ provider: "xingchi", model: "gpt-6.1-sol" }]
const WORKERS = [{ provider: "huaapi4deepseek", model: "deepseek-v4.1-flash" }]

async function run(list, prompt, label) {
  let lastError = null
  for (const route of list) {
    try {
      const out = await agent(prompt, { ...route, label })
      if (out) return out
    } catch (error) { lastError = error }
  }
  throw lastError ?? new Error("no route answered")
}
```

`stations.json` uses the same two arrays, so what you pick in the bar is what a workflow can consume.

## Limits

- Only providers the current process can route appear in the list; a provider whose `/v1/models` lookup fails is reported in the empty state instead of being listed.
- `session.create` joins the first workspace the sidebar lists.
- The bar renders only where the composer exists (conversation pages), not on the empty home screen.
- Ordering is priority, not weighted: a station is tried once per action.

## License

MIT
