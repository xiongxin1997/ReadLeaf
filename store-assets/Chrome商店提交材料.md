# 叶读 ReadLeaf · Chrome Web Store 提交资料

## 商店信息

**名称** 叶读 · 离线英汉划词

**简短描述** 免费开源的离线英汉查词。选中网页或 PDF 英文即显示中文，支持个人词条、专业词库和基础词库更新。

**详细描述**

叶读是一款为英文技术文档、学术论文和普通网页阅读设计的免费开源离线英汉查词扩展。

双击或拖选英文单词，松开鼠标就能在选词附近看到中文释义。约 75 万个词条、短语及词形映射保存在设备上，查词无需网络，不限制次数。

主要功能

- 网页选中即查，支持常见词形、短语和科技术语。
- 在线及本地 PDF 阅读器，支持可选文字的 PDF。
- 个人释义管理，专业词库导入、导出及备份。
- 一键更新基础词库或恢复随包词库。
- 所有功能免费，无需注册账号、激活或付费订阅。

支持 Chrome 140 或更新版本。扫描 PDF 需先 OCR，受密码保护的 PDF 需先解锁。词典提供单词及已收录短语释义。

项目代码公开。若愿意支持作者，可以在官方网站自愿赞赏，是否赞赏不会影响功能。

**类别** 教育（Education）

**语言** 简体中文

**发行范围** Public（公开） · 免费 · 根据运营需求选择地区

**官网 URL** https://xiongxin1997.github.io/ReadLeaf/

**源码 URL** https://github.com/xiongxin1997/ReadLeaf

**隐私政策 URL** https://xiongxin1997.github.io/ReadLeaf/privacy.html

**支持 URL** https://github.com/xiongxin1997/ReadLeaf/issues

## 图标与截图

- icon-128.png，128×128
- 01-web.png，1280×800
- 02-pdf.png，1280×800
- 03-dictionaries.png，1280×800
- 04-import.png，1280×800

## Privacy practices

**单一用途**

帮助使用者阅读英文网页及 PDF 文献，通过本机预置或导入的英汉词库，在用户选词处展示中文释义。

English: This extension helps users read English webpages and PDF documents by using an embedded and locally customizable English-Chinese dictionary to display Chinese definitions for selected text.

| 权限 | 审核说明 |
|---|---|
| storage | 保存开关和 PDF 阅读器一次性返回标记。个人、专业、基础词库保存在扩展自身 IndexedDB。 |
| http://*/*、https://*/* | 在普通网站读取用户明确选中的英文并显示释义，检测并打开用户指定的在线 PDF。用户主动更新基础词库时，访问固定的 GitHub 上游 ECDICT 数据地址。 |
| file:///* | 用户允许访问文件网址时，支持本地文本文件及 PDF 阅读；通过文件选择器打开的 PDF 在本机处理。 |

**Remote code** No。全部 JavaScript、PDF.js 及 WASM 随扩展打包。用户主动更新词库时仅下载 CSV 和版本元数据，校验后作为数据处理。

**数据用途和申报**

扩展处理网页上的选中文本、当前 PDF URL、本机文件和词库。查词、个人释义、本地 PDF 均留在本机，没有收集历史记录、分析统计、广告或账号服务。主动打开在线 PDF 时访问原文件地址，主动更新词库时访问 GitHub 上游文件地址。扩展不会向 GitHub 发送选词或个人词库。隐私声明以实际部署行为为准，如后台问卷包含本地处理范围，按事实申报相应类型。产品介绍页的赞赏与扩展功能无关。

**测试步骤（English）**

No sign-in or payment is required. All extension features are free.

1. Install the extension. Double-click an English word on an ordinary webpage and check the Chinese definition.
2. Open its PDF reader, choose a local text-based PDF, and double-click an English word.
3. Disconnect the internet and repeat the lookup.
4. Open dictionary management and add a personal definition; import the supplied template CSV if needed.
5. With a network connection, optionally click the base dictionary update to fetch the reference CSV from ECDICT. The original dictionary remains available if the update fails.
6. The optional About page links to public product documentation. It offers no paid features.

## 提交操作

先运行根目录 `bash tools/package.sh` 生成 ReadLeaf-v1.1.1-chrome.zip。ZIP 根目录为 manifest.json，已含第三方许可文件。打开 https://chrome.google.com/webstore/devconsole ，完成开发者账号注册及可能的一次性注册费。新增项目，上传 ZIP，按上方资料填写，提交审核。

[官方上架流程](https://developer.chrome.com/docs/webstore/publish) · [图片要求](https://developer.chrome.com/docs/webstore/images) · [隐私字段说明](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)
