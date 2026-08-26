# Changelog

鏈」鐩伒寰?[Keep a Changelog](https://keepachangelog.com/) 璇箟锛岀増鏈彿閬靛惊 SemVer銆?
## [1.2.11] - 2026

### Fixed
- 「继续任务」轮询器改为主进程内原生 fetch 定时器：此前以子进程方式在 agent/error 会话收尾时刻启动，会被生命周期管理收割导致 FAILED、按钮无效
- 增加令牌防串扰：连续多次失败时旧监听器不再抢占新目标的继续指令

## [1.2.10] - 2026

### Fixed
- 用户层 cordis.patch.yml 的 publicBase / continueWaitSec 此前未注入设置状态，重启后卡片按钮会错误回落 127.0.0.1——现作为 schema 种子默认值注入（v1.2.10）

### Changed
- architecture.svg 补充 XML 声明头

## [1.2.9] - 2026

### Changed
- 鎻愬彇 `phoneActionBase()` 鍏叡鍑芥暟锛屾敹鏁?publicBase 瑙ｆ瀽閫昏緫锛堝崱鐗囦笌澶辫触鎺ㄩ€佸叡鐢級

## [1.2.8] - 2026

### Added
- `publicBase` 閰嶇疆椤癸細鍙屽湴鍧€鏋舵瀯鈥斺€旀彃浠跺彂甯?杞璧版湰鏈哄湴鍧€锛堢數鑴戜笉鍐嶄緷璧?VPN锛夛紝鍗＄墖鎸夐挳鎸囧悜鎵嬫満鍙揪鐨勫澶栧湴鍧€

## [1.2.7] - 2026

### Added
- 澶辫触鎺ㄩ€併€屸柖锔?缁х画浠诲姟銆嶆寜閽細鐐规寜鍙戝竷 `c`锛岃疆璇㈠櫒鎹曡幏鍚庣粡 `agent.steer(createUserMessage(...))` 璁╁け璐ョ殑鍘?Agent 鍘熷湴缁х画
- `continueWaitSec` 璁剧疆椤癸紙60鈥?600s锛変笌璁剧疆椤点€岀户缁瓑寰呫€嶅惊鐜寜閽?
## [1.2.6] - 2026

### Removed / Fixed
- 娓呴櫎璋冭瘯鎺㈤拡锛涗慨姝?base64url 绌跨鐞嗚鐩稿叧鐨勮繃鏃舵敞閲?
## [1.2.5] - 2026

### Fixed
- 鍗＄墖 JSON 鐨?`priority` 鏀逛负鏁板瓧锛堟牴璺緞 API 鎷掓敹瀛楃涓插苟璇姤 40024锛夆€斺€旀寜閽崱鐗囪嚜姝ょ鍒扮鍙敤

## [1.2.0 ~ 1.2.4] - 2026

### Added / Fixed
- 瀹℃壒鍗＄墖甯?鉁呭厑璁?鉂屾嫆缁?鎸夐挳锛坣tfy action buttons锛?- 杩佺Щ鑷宠嚜寤?ntfy 鏈嶅姟鍣紙鎽嗚劚 ntfy.sh 姣忔棩閰嶉 429锛?- 鍗＄墖杞借嵎 base64url 绌跨 + 瀹夸富鍘熺敓 fetch 鐩磋繛浼樺厛銆佸瓙杩涚▼鍥炶惤

## [1.1.x] - 2026

### Added
- 鎵嬫満瀹℃壒閫氶亾锛堝洖澶?y/n 鍒讹級
- DSH 璁剧疆渚ф爮鐙珛銆屾墜鏈烘帹閫併€嶉潰鏉匡紙浜旈€氶亾寮€鍏?+ 鍦ㄥ満鏃堕棿绐楋級
- 澶氳疆娓呯悊涓庣ǔ瀹氬寲

## [1.0.0] - 2026

### Added
- 鍒濈増锛歫ob / subagent / turnError / turnDone / approval 浜旈€氶亾鎺ㄩ€?- 绌洪棽闈欓煶鍒ゅ畾銆乣phone_push_toggle` 鑱婂ぉ寮€鍏炽€丠TTP 琛ヤ竵鎺ュ彛銆乼opic 缂虹渷瀹夊叏鍋滅敤


