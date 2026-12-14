# Xthings Station UI

独立于 `Xthings Cloud` 的 Station 控制中心 UI 初版。项目使用原生 HTML/CSS/JavaScript，方便直接交给前端继续拆分成 Vue/React 页面。

## 运行

```bash
cd "/Users/admin/Downloads/Xthings Station"
python3 -m http.server 4180 --bind 127.0.0.1
```

然后打开 <http://127.0.0.1:4180>。

## 页面范围

- Overview：Station 状态、设备快捷操作、设备聚焦、活动记录
- Overview 风险层：VLM 风险识别、自动化失败、智能锁失败尝试、传感器异常、低电量事件
- Activity：参考 Home Assistant 时间线思路的统一事件流，支持按风险、设备、自动化、安全、传感器筛选
- Devices：Matter、Z-Wave、IP camera 统一设备卡片、搜索、协议筛选
- Automations：本地优先规则、运行历史、启停状态
- Live view：四路摄像头实时监控布局
- Playback：事件回放、时间轴和事件列表
- System settings：Station 身份、反向代理连接、协议适配器、备份与更新入口
- Account & access：用户、角色、二步验证、登录与注册预览

## 设计原则

1. 继承 Xthings Cloud 的浅灰页面、白色 surface、蓝色主色、左侧导航和圆角控件。
2. 通过 `Station` 上下文切换，让用户知道自己正在控制哪一个本地控制中心。
3. 在关键位置强调 `Runs on Station`、`Cloud bridge` 和 `Connected through reverse proxy`，区分本地执行和云端管理。
4. Matter、Z-Wave、IP camera 只作为能力和协议标签呈现，不把不同协议拆成三套产品。
5. 风险事件使用 “Needs attention” 集中入口，Activity 负责完整审计链路；VLM 只提供风险判断和置信度，最终处置仍由用户确认。
