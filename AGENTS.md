# 密匣 · Agent 同步操作手册

用户在网站上导出同步包后，按下面的步骤把它应用到仓库，并发布到 GitHub Pages。

- 仓库：`D:\workshop\private-vault`，远程仓库 https://github.com/RyanWang688/private-vault ，分支 `main`
- 网站：https://ryanwang688.github.io/private-vault/
- 同步包：`vault-sync-*.zip`（增量）或 `vault-backup-*.zip`（完整），默认在 `D:\chrome下载`
- git：系统 PATH 里没有 git，脚本会自动使用 GitHub Desktop 自带的 git

## 安全规则（必须遵守）
1. **绝不**向用户索要、输入或保存主密码和秘密钥匙（`PV1-…`），也不要尝试解密任何内容。
2. 只处理网站导出的密文同步包。不要打开或改写 `vault.json` 和 `blobs/*.bin` 的内容。
3. 只能通过 `tools/apply-sync.ps1` 修改 `vault.json` 和 `blobs/`。不要手动提交这两项，也不要提交应急包（`*应急包*.txt`）或任何明文文件。
4. 脚本报错时，不要用 `-Force` 重试，把 `RESULT` 里的 `error` 原样告诉用户。只有用户明确要求回退到旧版本时，才可以加 `-Force`。

## 步骤
在 PowerShell 中执行：

1. **预检**（不修改任何东西）
   ```powershell
   powershell -ExecutionPolicy Bypass -File D:\workshop\private-vault\tools\apply-sync.ps1 -Latest -DryRun
   ```
   如果用户指定了文件，把 `-Latest` 换成同步包的完整路径。确认 `zip` 是用户说的那个文件，`status` 为 `dry-run`。

2. **应用并推送**
   ```powershell
   powershell -ExecutionPolicy Bypass -File D:\workshop\private-vault\tools\apply-sync.ps1 -Latest
   ```

3. **确认网站已更新**（最多等 5 分钟）
   ```powershell
   powershell -ExecutionPolicy Bypass -File D:\workshop\private-vault\tools\verify-live.ps1
   ```

## 读取结果
两个脚本最后一行都输出 `RESULT {json}`。退出码 0 表示成功，1 表示失败。

| status | 含义 | Agent 应该做什么 |
|---|---|---|
| `dry-run` | 预检通过 | 继续第 2 步 |
| `pushed` | 已提交并推送，`add` / `remove` 是新增和删除的文件数 | 继续第 3 步 |
| `no-change` | 仓库已经是这个版本 | 告诉用户无需同步，结束 |
| `live` | 网站已更新 | 汇报完成，附上网站链接 |
| `timeout` | 网站还没更新 | 1–2 分钟后再运行第 3 步；仍超时就告诉用户 |
| `error` | 出错，仓库没有被改坏 | 把 `error` 告诉用户，不要自行修改或强推 |

如果 `missing` 大于 0，说明仓库还缺文件。请用户在网站“设置 → 同步与备份 → 完整备份”导出 `vault-backup-*.zip`，再运行第 2 步。

## 向用户汇报的模板
> 已同步：新增 {add} 个文件，删除 {remove} 个文件，网站已更新。按 Ctrl+F5 刷新查看：https://ryanwang688.github.io/private-vault/
