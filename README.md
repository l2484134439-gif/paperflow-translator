# PaperFlow Translator

网页端学术 PDF 整篇翻译工具原型。它的目标不是逐句复制到翻译框，而是把论文当作一个完整文档处理：解析 PDF、按版面分块、保护公式与引用、分段翻译、再输出可阅读的整篇译文。

## 已实现功能

- PDF 上传与页面级文本解析
- 按标题、正文、公式块、参考文献进行结构化分段
- 公式、变量、图表编号、引用编号占位保护
- 支持自定义保护正则，用于额外保护材料名、化学式、术语或编号
- 分批翻译，避免一次性长上下文导致错乱
- 支持页码范围，例如 `1-3,5`
- 支持源语言、目标语言和自定义翻译提示
- 支持翻译缓存，相同设置下重复处理会复用译文
- 默认使用 DeepSeek OpenAI 兼容接口，并支持检测模型列表
- 双语对照预览
- 支持仅译文 / 双语对照两种输出模式
- 页面版面块预览，展示段落在原 PDF 页面中的相对位置
- 公式保护清单，便于核查 LaTeX、变量和引用是否被改写
- 导出完整译文 HTML，浏览器打印时可另存为 PDF
- 导出文件包含任务报告，记录语言、页码范围、输出模式、翻译段数和缓存命中数
- 未配置 API 时自动进入演示译文模式

## 启动

```powershell
& "C:\Users\l2484\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" server.js
```

打开：

```text
http://localhost:4173
```

## 真实翻译配置

服务端支持 OpenAI 兼容的 Chat Completions 接口。可以直接在网页左侧的 `API 配置` 面板里填写：

- `API Base`，默认 `https://api.deepseek.com`，也可填写其他 OpenAI 兼容地址
- `模型`，默认 `deepseek-v4-flash`
- `API Key`

配置会保存到本机项目目录下的 `api-config.local.json`。页面只显示密钥预览，不会回显完整密钥。
可以点击 `检测模型` 从当前 Base 读取模型列表；未配置 Key 时，DeepSeek 会回退到内置模型候选。

也可以继续在启动前设置环境变量：

```powershell
$env:OPENAI_API_KEY="你的 API Key"
$env:TRANSLATE_MODEL="deepseek-v4-flash"
$env:TRANSLATE_API_BASE="https://api.deepseek.com"
& "C:\Users\l2484\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" server.js
```

如果不设置 `OPENAI_API_KEY`，工具会保留完整处理流程，但返回带有“演示译文”的文本，适合展示结构解析和公式保护能力。

如果配置 API 后仍显示“演示译文”，优先检查：

- 是否点击了 `保存配置`
- 是否点击 `测试连接` 并成功
- 是否仍处于 `演示` 模式，应切回 `本地代理`
- 是否命中了旧缓存，可点击 `清空翻译缓存`
- 是否勾选了 `接口失败时使用演示译文`，正式翻译时建议关闭

## 当前边界

- 可复制文本 PDF 效果最好。
- 扫描版 PDF 还没有接入 OCR，后续可增加 PaddleOCR / Tesseract 后端。
- 复杂双栏论文、跨页表格和密集公式页面已经做了基础版面分块，但还不是出版级重排。
- 目前导出为 HTML，使用浏览器打印可保存为 PDF；后续可以接入服务端 PDF 生成。

## 推荐后续扩展

- 增加 OCR 管线，支持扫描版论文。
- 增加公式区域检测模型，减少复杂公式被误切分。
- 增加术语表，让同一篇论文中的专业名词翻译保持一致。
- 增加译文编辑与人工校对状态。
- 增加 PDF 坐标回写，输出更接近原版的双语 PDF。
