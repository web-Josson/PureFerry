# 净渡 PureFerry

> 极简代理客户端 · 静态住宅 IP · 天然支持 Antigravity

[![License: MIT](https://img.shields.io/badge/License-MIT-00c2a8.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-3d7dff.svg)](#系统要求)
[![Core](https://img.shields.io/badge/Core-Mihomo-f5c518.svg)](https://github.com/MetaCubeX/mihomo)
[![Runtime](https://img.shields.io/badge/Runtime-Node.js%20%E2%89%A5%2016-34a853.svg)](https://nodejs.org)

**净渡** 是一个轻量的 Windows 代理客户端。它只做一件事：**把一份配置文件变成可直接使用的代理环境** —— 起内核、接管系统代理、验证真实出口，然后一键还原。不捆绑任何节点来源，不带任何服务器信息。

![主界面](docs/screenshot.png)

---

## 特性

| 特性 | 说明 |
|---|---|
| **零依赖运行** | 内置 Node 运行时与 Mihomo 内核，解压即用，无需安装任何环境 |
| **端口自动避让** | 界面端口 / 代理端口被占用时自动向后探测空闲端口，结果写入 `user-data/ports.json` |
| **系统代理自动接管** | 启动即写入系统代理，关闭软件或一键关闭时自动恢复原状 |
| **真实链路验证** | 一次性读取出口 IP、归属地、ASN 运营商、时区、机房标记、代理标记与流量泄漏 |
| **极简界面** | 无浏览器外壳，独立应用窗口，深色单页 |
| **配置无关** | 只认标准 Clash / Mihomo YAML，节点来源由使用者自行决定 |

---

## 快速开始

### 方式一：下载成品包（推荐）

1. 到 [Releases](https://github.com/web-Josson/PureFerry/releases) 下载 **`净渡PureFerry-v2.0.zip`**（[最新版](https://github.com/web-Josson/PureFerry/releases/latest)）；
2. **完整解压**到任意目录（不要只把 exe 拖出来，`core/` 与 `runtime/` 必须同目录）；
3. 双击 `启动净渡.vbs`（推荐，无黑框）。若 VBS 被安全策略禁用，改用 `启动净渡-备用.bat`。

首次启动会在桌面创建快捷方式，之后直接双击桌面图标即可。

> **使用 TUN（虚拟网卡）时**：请右键启动器选择「以管理员身份运行」。v2.0 已内置 `core/wintun.dll` 并修复了 v1.0 的 TUN 开关 BUG。

### 方式二：从源码运行

```powershell
git clone https://github.com/web-Josson/PureFerry.git
cd PureFerry

# 拉取运行时二进制（Node.js + Mihomo），约 160 MB
powershell -ExecutionPolicy Bypass -File .\scripts\fetch-runtime.ps1

# 启动
.\启动净渡.vbs
# 或前台调试：
# .\runtime\node.exe server.js 17890 7890
```

> 仓库不提交 `core/mihomo.exe` 与 `runtime/node.exe`（单文件超过 GitHub 100 MB 限制，也不该进版本历史）。
> `scripts/fetch-runtime.ps1` 会从 Node.js 官方与 Mihomo 官方 Release 拉取对应版本并解压到位。

### 载入配置并验证

| 步骤 | 操作 |
|---|---|
| 1. 载入 | 界面「载入配置」区：点输入框 → `Ctrl+V` 粘贴 YAML；或切到「上传配置文件」选择 `.yaml` / `.yml` / `.txt` |
| 2. 开启 | 点 **「智能开启」** → 写入配置、自检、拉起内核、接管系统代理 |
| 3. 验证 | 点 **「开始测试」** → 看到绿色「住宅节点正常」即配置成功 |

粘贴后输入框下方会显示「已识别 N 字符」，表示内容已读取。关闭软件或点「一键关闭」时，系统代理自动恢复。

---

## 配置文件格式

净渡使用 **标准 Clash / Mihomo YAML**。任何符合该规范的文件都能直接使用，不限定具体服务商。

### 最小可用示例

```yaml
proxies:
  - name: "节点A"
    type: socks5
    server: proxy.example.com
    port: 1080
    username: "username"
    password: "password"

proxy-groups:
  - name: "PROXY"
    type: select
    proxies:
      - "节点A"
      - DIRECT

rules:
  - MATCH,PROXY
```

### 结构说明

| 字段 | 说明 |
|---|---|
| `proxies` | 节点列表，每项必须含 `name`、`type`、`server`、`port` |
| `proxy-groups` | 策略组，决定流量走向，常用 `select`（手动）/ `url-test`（自动测速） |
| `rules` | 分流规则，自上而下匹配，最后一条通常是 `MATCH`（兜底） |

### 支持的节点类型

| 类型 | 说明 |
|---|---|
| `ss` / `ssr` | Shadowsocks 系 |
| `vmess` / `vless` | V2Ray 系 |
| `trojan` | Trojan |
| `hysteria` / `hysteria2` | 基于 QUIC 的高速协议 |
| `tuic` | QUIC 协议 |
| `http` / `socks5` | 标准代理协议 |
| `wireguard` | 自建 VPN |

### 链式代理（可选）

需要「跳板 → 落地」两段式链路时，用 `dialer-proxy`：

```yaml
proxies:
  - name: "跳板节点"
    type: trojan
    server: relay.example.com
    port: 443
    password: "xxx"

  - name: "落地节点"
    type: http
    server: exit.example.com
    port: 8080
    username: "user"
    password: "pass"
    dialer-proxy: "跳板节点"    # 经跳板节点连接落地
```

`dialer-proxy` 可多层嵌套，形成任意长度的链路。

### 分流规则写法

```yaml
rules:
  - DOMAIN-SUFFIX,example.com,PROXY      # 域名后缀匹配
  - DOMAIN,api.example.com,PROXY         # 完整域名匹配
  - DOMAIN-KEYWORD,google,PROXY          # 关键词匹配
  - GEOIP,CN,DIRECT                      # 按国家 IP 段分流
  - IP-CIDR,10.0.0.0/8,DIRECT            # IP 段匹配
  - MATCH,PROXY                          # 兜底
```

### 关于 `dns` 段

配置中可加入自定义 DNS 与 `hosts` 静态解析。这属于可选项，**与节点提供商相关**，应按所选服务的文档填写。若不确定，可省略整段，内核会使用默认 DNS。

---

## 界面说明

### 主界面

| 区域 | 功能 |
|---|---|
| 一键智能开启 | 启动 / 关闭代理，自动完成模式、系统代理、内核的联动 |
| ① 流量模式 | `规则`：按 rules 分流；`全局`：全部流量走代理 |
| ② 接管通道 | `系统代理`：浏览器等遵守系统设置的软件；`TUN`：接管全部流量（需要穿透系统代理的客户端时开启） |
| 载入配置 | 粘贴或上传配置文件 |
| 节点测试 | 对当前链路做真实出口检测 |

### 设置页

| 区域 | 内容 |
|---|---|
| 端口配置 | 界面端口、代理端口（启动器自动分配，冲突时自动避让） |
| 流量模式 | 规则 / 全局切换 |
| 运行状态 | 内核状态、系统代理状态、当前出口节点 |

### 节点测试字段

| 字段 | 含意 |
|---|---|
| 出口 IP | 对端看到的 IP |
| 归属 | 国家 / 城市 |
| 运营商 | AS 号与运营商名称 |
| 时区 | IP 所在时区；与本地不同属正常现象 |
| 机房 IP | 是否被判定为数据中心 IP（住宅 IP 应为「否」） |
| 代理标记 | 是否被标记为已知代理（应为「否」） |
| 流量泄漏 | 对比直连与走代理的出口，判断分流是否生效 |

> 测试结果依赖第三方 IP 信息库（`ip-api.com`）的判定，仅供参考。

---

## 工作原理

```
启动净渡.vbs ──▶ runtime\node.exe server.js <webPort> <mixPort>
                        │
                        ├─ HTTP 服务：界面 + 本地 API（127.0.0.1:webPort）
                        ├─ 拉起 core\mihomo.exe -d user-data -f config.yaml
                        ├─ 写注册表 HKCU\...\Internet Settings 接管系统代理
                        └─ 代理内核控制接口 127.0.0.1:9097（仅本机）
```

**端口分配逻辑**：启动器先检测占用，从 `17890`（界面端口）与 `7890`（代理端口）起逐个向后试探，最多 60 个候选。分配结果写入 `user-data\ports.json`，服务与界面都从该文件读取，保证两端端口始终一致。

**为什么用 VBS 启动**：Windows 上用 `wscript` 启动可以完全隐藏控制台窗口，避免黑框闪烁；同时具备修改注册表（系统代理）的权限。

### 本地 API

所有接口仅监听 `127.0.0.1`。

| 接口 | 方法 | 说明 |
|---|---|---|
| `/api/status` | GET | 内核运行状态、PID、当前端口 |
| `/api/selfcheck` | GET | 内核文件、界面文件、Node 版本自检 |
| `/api/start` | POST | 写入配置 → 校验 → 启动内核 → 接管系统代理 |
| `/api/stop` | POST | 关闭系统代理并结束内核 |
| `/api/mode` | POST | 切换 `rule` / `global` |
| `/api/proxies` | GET | 读取内核节点与策略组 |
| `/api/traffic` | GET | 实时与累计上下行流量 |
| `/api/test-node` | GET | 经内核出口检测真实 IP 与标记 |
| `/api/saved-config` | GET | 读取上次保存的原始配置 |
| `/api/clear-saved` | GET | 清除已保存的配置 |
| `/api/ports` | GET | 当前界面 / 代理 / 控制端口 |

---

## 目录结构

```
PureFerry/
├── core/
│   └── mihomo.exe          代理内核（不入库，脚本拉取）
├── runtime/
│   └── node.exe            Node 运行时（不入库，脚本拉取）
├── assets/
│   ├── pf-logo.ico         应用图标
│   └── pf-logo.png
├── docs/
│   └── screenshot.png      界面截图
├── scripts/
│   └── fetch-runtime.ps1   拉取 Node 与 Mihomo 二进制
├── index.html              界面（单文件，无构建步骤）
├── server.js               本地服务
├── 启动净渡.vbs             主启动器
├── 启动净渡-备用.bat         备用启动器（无 VBS 环境时使用）
├── package.json
├── CHANGELOG.md
├── LICENSE
└── user-data/              运行时数据（自动生成）
    ├── config.yaml         生成的配置
    ├── saved-config.yaml   用户原始配置
    ├── ports.json          端口记录
    └── app.log             运行日志
```

**`user-data/` 为运行时生成，删除后重新启动会自动重建。**

---

## 常见问题

### 启动失败

按提示排查：

1. **缺少文件** —— 必须完整解压，不要单独复制文件
2. **架构不支持** —— 需 64 位 Windows 10 / 11
3. **服务启动失败** —— 查看 `user-data\app.log`，通常是杀毒软件拦截了 `runtime\node.exe`
4. **找不到浏览器** —— Win10 / Win11 默认自带 Edge，若被卸载请在启动器提示后安装

### 界面打不开

VBS 被安全策略禁用时，用 `启动净渡-备用.bat` 启动。

### 端口冲突

启动器会自动寻找空闲端口，无需手动处理。实际端口写在 `user-data\ports.json`，也可在设置页查看。

### 配置校验失败

提示「配置格式有误」通常是：

- YAML 缩进错误 —— **只能用空格，不能用 Tab**
- 缺少必需字段（`name` / `type` / `server` / `port`）
- 节点密码或地址填错

### 测试显示中国大陆 IP

说明当前流量没有走代理。检查：

1. 配置文件里是否把检测域名（`ip-api.com`、`ipinfo.io`）指向代理组
2. 流量模式是否被切到了「规则」，而规则里没有覆盖这些域名
3. 内核是否真的启动成功（设置页看运行状态）

### 系统代理没有自动设置

关闭软件时自动恢复。若需手动确认，可在 Windows 设置 → 网络和 Internet → 代理 中查看。关闭软件后建议确认代理开关已关闭。

---

## 参与贡献

欢迎 Issue 与 PR：

1. Fork 本仓库并从 `main` 切出分支；
2. `index.html` 是单文件界面（无构建步骤），`server.js` 是零依赖 Node 服务，改完直接运行验证；
3. 提交前请确认：未提交 `user-data/`、未提交任何真实节点信息或密钥；
4. PR 描述里写清改动点与复现步骤。

发现安全问题时请勿公开提 Issue，先通过仓库主页的联系方式私下沟通。

---

## 免责声明

本软件仅提供**配置文件的加载与本地代理环境管理**功能。

- 不提供任何节点、带宽或网络接入服务
- 不内置任何服务器信息
- 使用者需自行准备配置文件，并对自己使用的网络线路与行为负责
- 请遵守所在地法律法规以及所使用服务商的条款

---

## 第三方组件

| 组件 | 许可 | 说明 |
|---|---|---|
| [Mihomo](https://github.com/MetaCubeX/mihomo) | GPL-3.0 | 代理内核，通过官方 Release 分发 |
| [Node.js](https://nodejs.org) | MIT | 运行时，通过官方分发包获取 |
| [ip-api.com](https://ip-api.com) | 免费非商用接口 | 出口 IP 归属与标记检测 |

---

## 许可证

[MIT](LICENSE) © 2026 PureFerry (web-Josson)
