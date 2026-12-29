# 每日背单词（WordQuest）

一个本地运行的 AI 背单词应用：粘贴词表即可开始学习，AI 现场出题、用你词库里的单词写阅读短文，按**遗忘曲线（SRS）**安排复习。

> 详细的安装部署步骤见 [本地运行指南.md](./本地运行指南.md)。

## 功能

- **学习**：AI 出选择题（选词填空 / 看词选义），答错本题组末重出一次；SM-2 间隔重复调度，答对间隔拉长、答错 4 小时后重练；支持键盘 1-4 / A-D 答题、Enter 下一题
- **错题复习**：一键只练历史答错过的词（按错误率排序）
- **打卡统计**：GitHub 风格热力图 + 连续打卡天数（数据来自 practice_logs 表）
- **查词**：搜索任意英文单词，显示音标/词性/简明英文释义/例句（有道英英词典，秒回；查不到时 DeepSeek 兜底），一键加入词库后自动进入 SRS 复习
- **阅读**：AI 用词库单词现场写英语小故事，目标词高亮、点击看释义听发音；读完可一键「练这些词」
- **难度定制**：中考 / 高考 / 四级 / 六级 / 考研 / 托福雅思，影响 AI 出题与写作难度
- **词库管理**：搜索、按字母/掌握度/最近练习排序、掌握度进度条、编辑词条、批量斩/删、导出 CSV、分页
- **导入**：粘贴任意格式文本（AI 自动整理成规范词条）或上传 Excel
- **发音**：美音/英音切换，单词用真人发音（有道/dictionaryapi），例句整句朗读
- **离线兜底**：DeepSeek 不可用时自动用词库生成备选题目和模板短文，学习不中断（界面标注「离线题」）

## 技术栈

React 19 + Vite + Tailwind + shadcn/ui ｜ Hono + tRPC ｜ Drizzle ORM + MySQL ｜ DeepSeek（OpenAI 兼容接口）

## 快速开始

```bash
npm install
cp .env.example .env        # 填入 MySQL 密码和 DeepSeek Key
npm run db:push             # 建表
npx tsx db/seed.ts          # 导入 320 词 + 960 题初始数据（可选）
npm run dev                 # 开发模式
# 或 npm run build && npm start   # 生产模式，访问 http://localhost:3000
```

## 常用命令

| 命令 | 作用 |
|------|------|
| `npm run dev` | 开发服务器（前后端一体，HMR） |
| `npm run build && npm start` | 生产构建并运行 |
| `npm test` | 运行单元测试（SRS 调度、题目校验、解析器） |
| `npm run check` | TypeScript 类型检查 |
| `npm run db:push` | 同步数据库表结构 |

## 数据表

- `words`：单词 + 学习进度（timesSeen/timesCorrect）+ SRS 字段（dueAt / intervalDays / ease）
- `questions`：AI 生成的缓存题目（含 source: ai / fallback）
- `essays`：AI 阅读短文
- `practice_logs`：每次答题/阅读曝光日志（打卡热力图与错题统计的数据源）

## 环境变量

```env
DATABASE_URL=mysql://root:密码@localhost:3306/wordquest
DEEPSEEK_API_KEY=sk-...
DEEPSEEK_BASE_URL=https://api.deepseek.com   # 任何 OpenAI 兼容服务均可
DEEPSEEK_MODEL=deepseek-chat
```

<!-- AITEAM_RUN_GUIDE_START -->
## 🚀 如何运行本项目

- **项目类型**：🌐 网页应用 (Node / Web)
- **运行说明**：点击「一键启动项目」启动本地网页服务，就绪后点击「在浏览器打开」即可直接使用「「每日背单词」精简闭环与划词插件设计蓝图」。
- **访问地址**：http://localhost:3000

### 1. 配置环境变量（如有）
```bash
cp .env.example .env
# 按注释填写 .env 中所需密钥或配置
```

### 2. 安装依赖（首次运行）
```bash
pnpm install
```

### 3. 启动运行
```bash
pnpm run dev
```

### 4. 构建 / 打包（可选）
```bash
pnpm run build
```

### 使用提示
- 默认访问地址：http://localhost:3000（如端口被占用会自动顺延，以实际输出网址为准）。

<!-- AITEAM_RUN_GUIDE_END -->
