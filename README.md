# 叶读 ReadLeaf

<p align="center"><img src="docs/assets/icon.png" width="88" alt="叶读"></p>

**免费、开源、离线的 Chrome 英汉划词工具。** 阅读技术文档、学术论文或英文网页时，选中单词即可查看中文释义。

- 网页与 PDF 双击、拖选即查。
- 本地约 75 万个词条、短语和词形映射，离线不限次数。
- 管理个人释义、导入专业词库、更新或恢复基础词库。
- 无账号、无激活码、无订阅、无广告。

[产品介绍与下载](https://xiongxin1997.github.io/ReadLeaf/) · [使用说明](使用说明.md) · [问题反馈](https://github.com/xiongxin1997/ReadLeaf/issues) · [支持作者](https://xiongxin1997.github.io/ReadLeaf/#support)

![在网页中选中单词立即查看释义](docs/web.png)

## 安装

桌面 Chrome 140 或更高版本。从 [Releases](https://github.com/xiongxin1997/ReadLeaf/releases) 下载 Chrome 扩展 ZIP 并解压，打开 `chrome://extensions/`，开启开发者模式，点击「加载已解压的扩展程序」，选择能够直接看到 `manifest.json` 的解压目录。若将本仓库克隆到本地，则选择 `extension` 目录。

详细功能和限制请阅读 [使用说明](使用说明.md)。

## 开发



## 目录

- extension/selection.js 在网页、扩展面板和 PDF 文本层中处理选词、输入区排除及释义卡片。
- extension/background.js 处理本地查词请求、PDF 阅读器跳转和一次性返回原阅读器。
- extension/manage.html 是管理入口，manage.js 负责预览、查询、备份及启动更新。import.js 用原生浏览器接口读取 CSV、TSV 和 XLSX 的第一张表。
- extension/dictionaries.js 按个人、专业、基础的顺序查询。store.js 使用扩展自身的 IndexedDB。个人与专业词条分开存放，基础索引和压缩分片在同一事务中切换。
- extension/update-worker.js 在管理页的独立 Worker 中运行 base-update.js。只从固定的 GitHub API 和 ECDICT 数据地址取回元数据与 CSV。对照 Git 文件标识、文件大小、列结构和条目规模进行检查后再压缩，下载内容不作为代码执行。
- extension/lookup.js 按分片末词二分定位，解压本地 gzip 词典，最多保留 6 个分片。
- extension/reader.js 和 extension/vendor/pdfjs 使用本地 PDF.js 5.6.205 读取 PDF 和文字层。
- tools/dict_terms.txt 是词条修订表。tools/dict_build.py 下载固定提交、校验源文件并生成词库，需要 Python 3.10+。首次重建需联网。变更内置修订表后重新运行该脚本，会同时生成 dict/baseline.js。日常维护个人词条和专业术语可以直接使用管理页面。
- tools/pdf-vendor.sh 接受本地 pdfjs-dist 5.6.205 包目录，复制随包交付的代码、字体、映射、WASM 和许可。tools/icon.cjs 使用 sharp 生成图标。

## 验证

使用 Node.js 24。在项目根目录运行以下命令。浏览器测试需要 Playwright、pdf-lib 和桌面 Chrome，默认使用 /usr/bin/google-chrome，其他路径可设 CHROME。测试启动单独的临时浏览器配置，不修改已有用户配置。

```sh
node tests/dict.mjs
node tests/browser.cjs
node tests/import.cjs
node tests/library.cjs
```

默认浏览器测试由本机提供临时网页和 PDF。导入测试还需带有 openpyxl、xlsxwriter 的 Python，可通过 PYTHON 指定。测试分别验证断网查词、词形和短语、输入区排除、卡片定位、30 页本地 PDF、无字页、跳页和缩放、链接打开与原生阅读器回退。用已知 PDF 排版坐标点选单词，检查不可见文字层是否对齐。测试截图写入 tmp/qa。


可选验证包括以下命令。

- `node tests/base.mjs /path/to/ecdict.csv` 对比基础词库生成结果，使用与内置版相同版本的 CSV。未提供 CSV 时下载锁定版本。包括模拟新版、下载中断、版本不匹配及逐条校验。
- `node tests/library.cjs --live` 在临时配置中通过管理页按钮访问 GitHub，下载数据并测试保留自定义内容、取消和恢复内置版。指定环境变量 XLSX=tmp/import/inline.xlsx 可同时跑文件选择器的 Excel 导入测试，需先运行导入测试生成样本。
- `node tests/base-browser.cjs --live` 单独测试在线基础词库更新及断网查词。

## 参与与授权

欢迎提交问题、改进建议与 Pull Request。叶读应用代码使用 [MIT](LICENSE) 许可，第三方词库和 PDF.js 保留独立许可及署名，详见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。所有功能免费开放。如果你愿意支持后续维护，可以通过[项目介绍页](https://xiongxin1997.github.io/ReadLeaf/#support)自愿赞赏。
