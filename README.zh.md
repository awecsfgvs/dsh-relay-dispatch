# dsh-relay-dispatch

在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 输入框下面加一条「中转站调度」：按优先级选好**指挥**和**执行**两组模型路由，点一下就用在第一个能响应的站开新对话。

英文说明见 [README.md](README.md)。

## 它做什么

- 读实时模型目录（`session.modelCatalog`），也就是**设置 → 模型**里已经配好的那些中转站。
- 输入框下面一个紧凑按钮，点开是命令面板式浮层：搜索框、可滚动的候选列表、两个角色。
- **指挥**：新对话应该跑在哪些站上。点行加入列表，按顺序排队，第一个能响应就用它。
- **执行**：双模型分工里「干活」的那一侧（例如 GPT 规划审核、DeepSeek 实现）。
- 选中的行是绿底 + `✓` + 优先级序号，`↑` `↓` 调顺序，`✕` 移除。
- **用第一个可用站开对话**：按指挥列表顺序逐个 `session.create` + `session.selectModel`，哪个成功就打开哪个会话。
- **兜底顺序**：你排的列表全部不可用时，最后一步落到**部署默认模型**（`modelCatalog` 的 `default`），模型不是你列表里的任何一个时才用它。
- **复制 stations.json**：把两个数组导出成 JSON，直接粘进 workflow 模板的路由列表。

配置只存在浏览器 `localStorage`（`relay-dispatch.config.v3`），不写进 DSH profile。

## 安装

```sh
dsh plugin --profile web add dsh-relay-dispatch
```

或直接从本仓库装：

```sh
dsh plugin --profile web add github:awecsfgvs/dsh-relay-dispatch
```

装完需要重启一次（bundle 补丁在启动时解析），之后随便进一个对话，输入框下面就有那排按钮。

## 双模型分工

这条调度条管的是「会话本身跑在哪个站」。要做「一个模型规划、另一个实现、第一个再审核」，配合 DSH 自带的 `workflow` 工具——里面的 `agent(prompt, { provider, model })` 能直接寻址任意已注册中转站，不需要动这个插件：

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
  throw lastError ?? new Error("没有站能响应")
}
```

`stations.json` 用的是同两个数组，界面上选的顺序就是 workflow 里的回退顺序。

## 限制

- 只列出当前进程能路由的 provider；某个站的 `/v1/models` 拉取失败时，会在空状态里点名报出来，而不是假装它不存在。
- `session.create` 新建的会话加入侧栏第一个工作区。
- 输入框不存在的地方（比如空态首页）不渲染这条调度条。
- 顺序是优先级，不是权重：每次动作每个站只试一次。

## 许可

MIT
