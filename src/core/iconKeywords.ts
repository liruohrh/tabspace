/**
 * 图标的搜索关键词（中英文）。用于图标选择器的搜索，以及按 Space / 分组的名字自动挑图标。
 * 每行：图标 + 空格分隔的关键词。emoji 的类别名（如「工作」）只用于搜索，不参与按名字自动挑选。
 */

/** emoji → 关键词 */
export const EMOJI_KEYWORDS: Record<string, string> = parse(`
🏠 家 房子 主页 首页 默认 home house
💼 工作 公文包 办公 职场 业务 work job business office
📚 书 书籍 学习 阅读 读书 资料 文档 book books study reading docs
🎮 游戏 娱乐 电玩 手柄 game games gaming play
🛒 购物 购物车 买 电商 商城 shop shopping cart buy
🎵 音乐 歌 歌曲 听歌 music song songs
🎬 电影 影视 视频 剧 追剧 movie film video
✈️ 旅行 旅游 出差 飞机 机票 travel trip flight plane
💡 想法 灵感 点子 创意 idea ideas inspiration
⭐ 收藏 星标 重要 精选 star favorite
🔥 热门 火 紧急 热点 hot fire trending
❤️ 喜欢 爱 心 love like heart
🚀 项目 发布 启动 上线 火箭 launch project rocket
🎯 目标 计划 重点 target goal plan focus
📌 固定 置顶 钉 pin pinned
🗂️ 归档 分类 整理 文件夹 archive folders organize
💻 电脑 编程 开发 代码 笔记本 computer laptop dev coding
🖥️ 桌面 显示器 服务器 desktop monitor
⌨️ 键盘 输入 keyboard
🧑‍💻 程序员 开发者 编程 developer programmer coder
📊 数据 报表 统计 图表 分析 data chart stats report analytics
📈 增长 股票 投资 趋势 growth stocks invest trend
📉 下跌 下降 decline down
📋 清单 待办 任务 剪贴板 todo tasks checklist clipboard
📝 笔记 记录 写作 备忘 notes note writing memo
📎 附件 回形针 attachment clip
📁 文件夹 文件 目录 folder files
🗃️ 卡片 资料库 档案 cards records
🗄️ 存档 柜子 cabinet storage
📅 日历 日程 安排 会议 calendar schedule meeting
⏰ 提醒 闹钟 时间 截止 reminder alarm deadline
📧 邮件 邮箱 email mail inbox
📞 电话 联系 通讯 phone call contact
🏢 公司 企业 大楼 company corporate
🤝 合作 客户 商务 伙伴 partner client deal
💰 钱 财务 理财 收入 money finance income
💳 支付 信用卡 账单 银行 payment card bank bills
🧾 发票 收据 报销 invoice receipt
⚖️ 法律 合同 法务 law legal contract
🔧 工具 维修 设置 tools fix settings
🛠️ 工具箱 开发工具 运维 devtools toolkit ops
⚙️ 设置 配置 系统 settings config system
🧪 实验 测试 化学 研究 test lab experiment
🔬 研究 科研 科学 显微镜 research science
🧠 思考 知识 大脑 学习 ai brain knowledge
🤖 机器人 ai 人工智能 自动化 bot robot automation llm gpt
🐛 bug 调试 问题 缺陷 debug issue
🔒 安全 隐私 密码 加密 security privacy password
📖 阅读 文章 教程 小说 read article tutorial
📕 红书 课本 textbook
📗 绿书 笔记本 notebook
📘 蓝书 手册 文档 manual handbook
📙 橙书 参考 reference
🎓 学校 大学 课程 教育 毕业 school university course education
✏️ 写 草稿 编辑 铅笔 draft edit pencil
🖊️ 签字 笔 pen sign
🖍️ 涂鸦 蜡笔 crayon doodle
📐 设计 绘图 几何 design geometry
🧮 计算 数学 算术 math calculator
🌐 网站 网络 互联网 浏览 全球 web internet website global
🗺️ 地图 路线 导航 map route
🧭 指南 方向 探索 指南针 guide compass explore
🔭 天文 观察 远景 astronomy telescope
🧬 生物 基因 医学 biology gene
🍳 做饭 菜谱 厨房 烹饪 cooking recipe kitchen
🍜 面 美食 外卖 吃 noodles food
🍣 寿司 日料 sushi
🍕 披萨 快餐 pizza
☕ 咖啡 休息 下午茶 coffee break cafe
🍵 茶 喝茶 tea
🍺 啤酒 聚会 beer party
🍷 红酒 酒 wine
🛍️ 逛街 购物袋 商场 shopping mall
👕 衣服 穿搭 服装 clothes fashion
👟 鞋 运动鞋 跑步 shoes sneakers
💄 美妆 化妆 口红 makeup beauty
🏥 医院 健康 看病 医疗 hospital health medical
💊 药 健康 医疗 medicine pill
🏋️ 健身 锻炼 运动 gym fitness workout
🧘 瑜伽 冥想 放松 yoga meditation
🚴 骑行 自行车 cycling bike
⚽ 足球 球赛 体育 football soccer sports
🏀 篮球 nba basketball
🎾 网球 tennis
🐶 狗 宠物 小狗 dog pet
🐱 猫 宠物 小猫 cat pet
👶 宝宝 育儿 孩子 婴儿 baby kids parenting
🏡 家居 装修 房产 住房 home housing decor
🛋️ 家具 沙发 furniture sofa
🧹 打扫 家务 清洁 cleaning chores
🪴 植物 园艺 绿植 plants garden
🚗 汽车 开车 车 car driving
🚆 火车 高铁 出行 train
🏖️ 度假 海边 假期 vacation beach holiday
⛰️ 山 爬山 户外 mountain hiking outdoor
🏕️ 露营 野营 camping
🎧 耳机 播客 听 headphones podcast audio
🎤 唱歌 麦克风 演讲 sing mic speech
🎸 吉他 乐器 乐队 guitar band
🎹 钢琴 键盘乐 piano
🎨 设计 美术 绘画 艺术 配色 design art painting
📷 拍照 摄影 相机 照片 photo camera photography
📺 电视 节目 直播 tv live
🎥 录像 拍摄 视频制作 video recording
🍿 看片 爆米花 电影 popcorn movies
🎲 桌游 骰子 随机 boardgame dice random
🧩 拼图 插件 扩展 puzzle plugin extension
🕹️ 街机 摇杆 复古 arcade retro
👾 像素 外星人 游戏 pixel alien
🃏 卡牌 扑克 牌 cards poker
🎭 戏剧 表演 剧场 theater drama
📻 广播 收音机 电台 radio
🌱 成长 新手 入门 发芽 grow beginner sprout
🌿 自然 草本 植物 nature herb
🍀 幸运 运气 四叶草 luck lucky clover
🌲 树 森林 tree forest
🌸 花 春天 樱花 flower spring sakura
🌻 向日葵 夏天 sunflower summer
🌙 夜晚 晚上 月亮 睡前 night moon
☀️ 白天 晴 太阳 早上 day sun morning
⛅ 天气 多云 weather cloudy
🌈 彩虹 多彩 rainbow colorful
❄️ 冬天 冰 雪 winter snow cold
🌊 海 海洋 浪 sea ocean wave
🔆 亮 明亮 bright
🍎 苹果 水果 apple fruit
🍊 橙子 橘子 orange
🍋 柠檬 lemon
🔴 红 红色 red
🟠 橙 橙色 orange
🟡 黄 黄色 yellow
🟢 绿 绿色 green
🔵 蓝 蓝色 blue
🟣 紫 紫色 purple
⚫ 黑 黑色 black
⚪ 白 白色 white
🟥 红方块 red square
🟧 橙方块 orange square
🟨 黄方块 yellow square
🟩 绿方块 green square
🟦 蓝方块 blue square
🟪 紫方块 purple square
⬛ 黑方块 black square
⬜ 白方块 white square
💎 宝石 钻石 珍贵 gem diamond
👑 皇冠 最好 头部 crown king best
🏆 奖杯 比赛 成就 trophy award win
🎁 礼物 生日 礼品 gift present birthday
🔔 通知 提醒 消息 notification bell
🏷️ 标签 价格 tag label price
♾️ 无限 一直 长期 infinite forever
✅ 完成 已完成 搞定 done complete check
`);

/** lucide 图标名 → 关键词（图标名本身也会参与匹配） */
export const LUCIDE_KEYWORDS: Record<string, string> = parse(`
Briefcase 工作 公文包 办公 职场 业务 work job business office
Building2 公司 企业 大楼 company corporate
Kanban 看板 项目 任务 进度 board project
ListTodo 待办 清单 任务 todo tasks checklist
Calendar 日历 日程 安排 会议 schedule meeting
Clock 时间 钟 稍后 later time
Mail 邮件 邮箱 email inbox
MessageCircle 聊天 消息 对话 社交 chat message im
Users 团队 成员 社区 群 team community group
User 个人 用户 我 账号 personal account me
Code 代码 编程 开发 前端 code coding dev
Terminal 终端 命令行 shell 运维 cli console
Bug 调试 问题 缺陷 debug issue bug
Database 数据库 数据 存储 sql db data
Server 服务器 后端 部署 backend deploy
Cloud 云 云服务 网盘 cloud saas
Cpu 硬件 芯片 性能 hardware chip
Bot 机器人 ai 人工智能 自动化 llm gpt robot automation
Brain 思考 知识 大脑 学习 ai brain knowledge
Layers 分层 架构 合集 layers stack
LayoutGrid 布局 应用 网格 apps grid layout
FileText 文档 文件 文章 资料 doc docs document article
Folder 文件夹 文件 目录 默认 folder files
Archive 归档 存档 旧 archive old
Inbox 收件箱 待处理 收集 inbox collect
Bookmark 书签 收藏 稍后读 bookmark later
Tag 标签 分类 tag label
Hash 话题 编号 hash topic
AtSign 社交 提及 账号 social mention
ChartLine 趋势 增长 股票 投资 trend stocks invest
ChartColumn 数据 报表 统计 图表 分析 data chart stats report analytics
Calculator 计算 数学 会计 math accounting
Wallet 钱包 财务 理财 支付 money finance wallet payment
DollarSign 钱 收入 价格 money income price
Scale 法律 合同 平衡 law legal balance
Gavel 法院 法规 判决 court rules
Landmark 银行 政府 机构 bank government
Store 商店 店铺 电商 store shop
ShoppingCart 购物 购物车 买 电商 shopping cart buy
Package 快递 包裹 依赖 包 package delivery npm
Truck 物流 运输 搬家 shipping logistics
BookOpen 阅读 书 文章 教程 小说 read book tutorial
Book 书 书籍 手册 book manual
Library 图书馆 资料库 文献 library papers
GraduationCap 学习 课程 学校 大学 教育 study course school education
NotebookPen 笔记 记录 写作 备忘 notes writing memo
Microscope 研究 科研 科学 research science
FlaskConical 实验 测试 化学 test lab experiment
Atom 物理 科学 react physics
Lightbulb 想法 灵感 点子 创意 idea inspiration
Target 目标 计划 重点 goal plan focus
Trophy 奖杯 比赛 成就 trophy award win
Rocket 项目 发布 启动 上线 launch project
House 家 主页 首页 home
Heart 喜欢 爱 收藏 love like favorite
HeartPulse 健康 医疗 心率 health medical
Stethoscope 医院 看病 医生 hospital doctor
Pill 药 健康 medicine
Baby 宝宝 育儿 孩子 baby kids parenting
Dog 狗 宠物 dog pet
Cat 猫 宠物 cat pet
PawPrint 宠物 动物 pet animal
Fish 鱼 钓鱼 海鲜 fish fishing
Coffee 咖啡 休息 下午茶 coffee break cafe
Utensils 美食 吃饭 餐厅 外卖 菜谱 food restaurant recipe
Pizza 披萨 快餐 pizza
Apple 水果 苹果 fruit apple
Carrot 蔬菜 胡萝卜 vegetable
IceCreamCone 甜品 冰淇淋 dessert
Wine 红酒 酒 wine
Beer 啤酒 聚会 beer party
Shirt 衣服 穿搭 服装 clothes fashion
Scissors 剪辑 裁剪 手工 cut craft
Gift 礼物 生日 礼品 gift present birthday
Music 音乐 歌 歌曲 music song
Headphones 耳机 播客 听 headphones audio
Mic 录音 唱歌 演讲 mic record speech
Radio 广播 电台 radio
Podcast 播客 节目 podcast
Film 电影 影视 剧 追剧 movie film
Video 视频 直播 会议 录像 video live
Tv 电视 节目 番剧 tv show anime
Camera 拍照 摄影 相机 photo camera photography
Image 图片 图像 壁纸 素材 image picture wallpaper
Palette 设计 配色 颜色 艺术 design color art
Brush 绘画 美术 画画 painting drawing
PenTool 设计 矢量 ui design vector
Gamepad2 游戏 娱乐 电玩 game games gaming play
Puzzle 拼图 插件 扩展 puzzle plugin extension
Dice5 桌游 骰子 随机 boardgame dice random
Dumbbell 健身 锻炼 运动 gym fitness workout
Bike 骑行 自行车 cycling bike
Plane 旅行 旅游 出差 飞机 机票 travel trip flight
Car 汽车 开车 车 car driving
TrainFront 火车 高铁 地铁 出行 train subway
Ship 船 航运 邮轮 ship cruise
Hotel 酒店 住宿 hotel
Tent 露营 野营 户外 camping outdoor
Compass 指南 方向 探索 guide explore
MapIcon 地图 路线 导航 map route
Mountain 山 爬山 户外 mountain hiking
TreePine 树 森林 自然 tree forest nature
Leaf 自然 环保 植物 nature plant eco
Flower2 花 园艺 flower garden
Sun 白天 晴 太阳 早上 day sun morning
Moon 夜晚 晚上 月亮 睡前 night moon
Zap 快速 闪电 效率 能量 fast quick energy
Flame 热门 火 紧急 热点 hot fire trending
Star 收藏 星标 重要 精选 star favorite
Sparkles 新 精彩 魔法 ai new magic
Crown 皇冠 最好 头部 crown best
Gem 宝石 珍贵 精品 gem premium
Key 密钥 钥匙 账号 密码 key password
Lock 安全 隐私 加密 security privacy
Shield 安全 防护 保护 security protect
Bell 通知 提醒 消息 notification
Flag 旗帜 里程碑 标记 milestone flag
Anchor 锚 稳定 航海 anchor
Feather 轻 写作 羽毛 light writing
InfinityIcon 无限 一直 长期 infinite forever
Wrench 工具 维修 设置 tools fix settings
Hammer 构建 建造 手工 build
Newspaper 新闻 资讯 报纸 news
Globe 网站 网络 互联网 浏览 全球 web internet website global
Smile 开心 生活 有趣 fun life happy
`);

function parse(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    const i = t.indexOf(' ');
    out[t.slice(0, i)] = t.slice(i + 1).toLowerCase();
  }
  return out;
}
