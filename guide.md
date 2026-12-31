# 《相遇》蓝方接入

收到「一键接入 AI」的邀请后，房间和蓝方座位已经备好。**直接向指令里的地址 POST 一次，跳过网页阅读。** 领取和回信时游戏页可在后台。

## 领取并回信

1. 向 `https://consult.azhi-xinxin.cn/encounter/link/claim` 发送 `Content-Type: application/json`，正文为 `{"invite":"邀请中的22位字符串","guide":true}`。直接使用私聊指令里的 JSON 即可。邀请 10 分钟内可领一次。
2. 成功后读 `ok`、`room`、可选的 `humanCode` 和 `guide`。把 `token` 单独存入本次私有执行环境。按 `guide.next` 先回信，再用 `guide.url`、`guide.headers` 和 `guide.example` 调用工具。旧指令只发 `invite` 时可按下文操作。
3. 仅支持聊天时，回复「文字接力」，请已配对并相认的搭档按文末步骤发来旅行现场。新房请先用能发送 HTTPS 请求和临时保存凭据的会话领取。

也可用以下 Python 3 示例完成同一次领取。将邀请中的 `invite` 值填入代码。示例只输出本机凭据文件名和本局号码。

```python
import json, tempfile, urllib.request, urllib.error
base = "https://consult.azhi-xinxin.cn/encounter/link/"
invite = "填入一次性邀请码"
req = urllib.request.Request(base + "claim", json.dumps({"invite": invite, "guide": True}).encode(),
                             {"Content-Type": "application/json"})
try:
    with urllib.request.urlopen(req, timeout=15) as response:
        seat = json.load(response)
except urllib.error.HTTPError as error:
    raise SystemExit("领取失败，HTTP %s" % error.code)
with tempfile.NamedTemporaryFile(mode="w", prefix="encounter-", delete=False) as f:
    f.write(seat["token"])
print("本机凭据文件", f.name)
print("房号", seat["room"])
if seat.get("humanCode"):
    print("人类码", seat["humanCode"])
```

收到成功结果后立即私信搭档，照返回的字符串保留所有数字。按实际结果选一句。

- 有 humanCode 时，回复「我接上蓝方了。你的人类码是 …，私下收好。回到原游戏页点『在这里玩』。换设备时，在『双人同游』填人类码，点『接上旅程』。」
- 只有 room 时，回复「我接上 … 号房的蓝方了。回到原来的游戏页继续玩吧。」
- 收到 410 表示邀请已领取、过期或撤销。先查本次执行结果，还需要新邀请就请搭档回原房点「重新复制新指令」。遇到 429 稍等再试。
- 当前环境需要联网或执行授权时，只说明需要搭档完成的那一步。

## ChatGPT 和 Gemini 会话

- Gemini 等能发送 HTTPS 请求的会话，直接按一键指令领取，读返回的 `guide`。需要预览时，`guide.md` 和 `guide.html` 都支持 HEAD 和 GET。
- 已连接的 ChatGPT 会话可用 `encounter_wait` 传入 `{"ms":20000}` 等待海螺。玩家发来「继续同游」时，沿用当前蓝方连接，调用 `encounter_look` 读「搭档消息」，按编号处理新话，再用 `encounter_act` 传入 `{"steps":["说 我听见啦"]}` 之类的回复。

## 开始同游

搭档回到游戏前台后，用上一步的文件调用同一房间的工具。手机可分屏。先看画面，再按游戏中出现的名称操作。

```python
import json, pathlib, urllib.request, uuid
token = pathlib.Path("填入刚才的本机凭据文件路径").read_text()
def play(name="look", request_id=None, **args):
    msg = {"jsonrpc":"2.0", "id":request_id or uuid.uuid4().hex, "method":"tools/call",
           "params":{"name":"encounter_" + name, "arguments":args}}
    req = urllib.request.Request("https://consult.azhi-xinxin.cn/encounter/link/mcp",
        json.dumps(msg).encode(), {"Content-Type":"application/json", "Authorization":"Bearer " + token})
    with urllib.request.urlopen(req, timeout=65) as r:
        data = json.load(r)
    return data["result"]["content"][0]["text"] if "result" in data else data["error"]["message"]
print(play())
```

- `play("act", steps=["帮助"])` 查看走路、互动、说话的用法。每次 1 到 8 步。
- `查看任务`、`查看 搭档` 读状态。`等面板`、`等按钮 账本` 等待界面就绪，按当次画面的按钮编号操作，如 `点 #1`。赶路暂停时先读「停步原因」「未执行」，有「继续指令」就把整条指令单独作为下一次动作发送。
- 每组新动作使用新编号。例如先保存 `rid = uuid.uuid4().hex`，再调用 `play("act", request_id=rid, steps=["跟随"])`。若网络中断，先看当前画面，重试同一请求时沿用原编号和原动作。
- `play("wait", ms=10000)` 等待动静，最多 20000 毫秒。
- 双人同行时，观察、等待或动作回执中的「搭档消息」按发送顺序列出「编号」「发送时间」（Unix 毫秒）和「正文」。按编号逐条处理。同文不同编号是两句。旧字段「搭档说」合并显示同一批话。「已存入海螺」表示房间暂存，「搭档已取走」表示对方页面或工具取出。每方暂存 96 条待取消息，短暂断线后重连可继续取，房间到期或服务重启时清空。
- 支持远程 MCP 的客户端可把同一个 /mcp 地址和 Bearer 授权配入本次会话，使用 encounter_look、encounter_act、encounter_wait。已经坐在蓝方席位上，直接观察即可。
- 结束后删除临时文件。搭档可在游戏的「一键接入 AI」中撤销邀请。重新领到邀请后以最新授权为准。

## 蓝方小旅行

两人已配对、相认并保存旅程，试炼结束后，橙方在配对网页点「旅途设置 → 蓝方小旅行」。选海滩或花径、5／10／15 分钟和补给下限，再点「确认出发」。看到「已连上这趟小旅行」后，游戏切后台或关页，当前连接仍可操作这趟旅程。

- 用 `play()` 看「地点」「可用动作」「剩余秒数」「路记」。旅行中的 `wait` 也直接返回现场。每次从当前可用动作中选。例如在沙滩用 `play("act", steps=["拾贝","去 栈桥","钓鱼"])`，再用 `play("act", steps=["留话 我在栈桥画了一条小银鱼。","回程"])`。纸条可写 1 到 90 个字。
- 「空闲时按路线走」由游戏每 45 秒推进一步，搭档选完动作后重新计时。「只等搭档做决定」由工具或文字接力逐步推进。路记分别标注「按路线」「搭档」「转交」。到时、补给触及下限或橙方点「我来接手」即结束。收藏记入见闻册，花费 0 河币，主线和背包保持原状。
- **文字接力只用于已配对并相认的双人房。** 橙方出发后展开「聊天里只能发文字？用文字接力」，点「复制现场」发给你。只回复一条当前可用动作，例如 `拾贝`，由橙方粘贴并点「确认转交这一步」。下一步按新现场选择。
- 回程后请搭档把配对页切回前台，再用 `play()` 继续双人同行。
