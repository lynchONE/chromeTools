/* 中英文网页地址识别、整段地址智能解析与多语言映射核心模块（零外部依赖，可同时在扩展与 Node 测试环境运行） */
((root) => {
  const ADDRESS_PROFILES_KEY = "quiet-play:address-profiles";
  const ADDRESS_SETTINGS_KEY = "quiet-play:address-settings";
  const ADDRESS_PRESETS_SEEDED_KEY = "quiet-play:address-presets-seeded";

  const DEFAULT_ADDRESS_SETTINGS = {
    enabled: true,
    showFloatingBar: true,
    autoFillSilent: false,
    overwriteFilled: false,
    languageMode: "auto", // "auto" | "zh" | "en"
    ignoredSites: []
  };

  const FIELD_LABELS = {
    fullName: "姓名 / 收件人",
    firstName: "名 (First Name)",
    lastName: "姓 (Last Name)",
    phone: "手机号 / 电话",
    phoneCountryCode: "国际区号",
    email: "电子邮箱",
    country: "国家 / 地区",
    province: "省 / 州",
    city: "城市",
    district: "区 / 县",
    regionCombined: "所在地区",
    street1: "街道地址",
    street2: "门牌 / 公寓",
    fullAddress: "完整地址",
    postalCode: "邮政编码",
    company: "公司 / 单位"
  };

  const CORE_ADDRESS_FIELDS = new Set([
    "street1",
    "street2",
    "fullAddress",
    "postalCode",
    "province",
    "city",
    "district",
    "regionCombined",
    "country"
  ]);

  /* ===== 常见国家/地区中英对照词典 ===== */
  const COUNTRIES = [
    { code: "CN", alpha3: "CHN", dial: "+86", zh: "中国", zhAliases: ["中华人民共和国", "中国大陆", "中国内地", "大陆"], en: "China", enAliases: ["People's Republic of China", "PRC", "Mainland China", "China Mainland"] },
    { code: "US", alpha3: "USA", dial: "+1", zh: "美国", zhAliases: ["美利坚合众国"], en: "United States", enAliases: ["United States of America", "U.S.", "U.S.A.", "USA", "America"] },
    { code: "HK", alpha3: "HKG", dial: "+852", zh: "中国香港", zhAliases: ["香港", "香港特别行政区"], en: "Hong Kong", enAliases: ["Hong Kong SAR", "Hong Kong, China", "Hong Kong SAR China"] },
    { code: "MO", alpha3: "MAC", dial: "+853", zh: "中国澳门", zhAliases: ["澳门", "澳门特别行政区"], en: "Macao", enAliases: ["Macau", "Macao SAR", "Macau SAR"] },
    { code: "TW", alpha3: "TWN", dial: "+886", zh: "中国台湾", zhAliases: ["台湾", "台湾省", "台灣", "臺灣", "台灣省", "中國台灣", "中國臺灣", "中华台北", "中華台北"], en: "Taiwan", enAliases: ["Taiwan, China", "Taiwan Province of China", "Taiwan, Province of China", "Chinese Taipei", "Taiwan (Province of China)", "Taiwan, R.O.C."] },
    { code: "GB", alpha3: "GBR", dial: "+44", zh: "英国", zhAliases: ["大不列颠", "联合王国"], en: "United Kingdom", enAliases: ["UK", "U.K.", "Great Britain", "Britain", "England"] },
    { code: "JP", alpha3: "JPN", dial: "+81", zh: "日本", zhAliases: ["日本国", "日本國"], en: "Japan", enAliases: ["Nippon", "Nihon"] },
    { code: "CA", alpha3: "CAN", dial: "+1", zh: "加拿大", zhAliases: [], en: "Canada", enAliases: [] },
    { code: "AU", alpha3: "AUS", dial: "+61", zh: "澳大利亚", zhAliases: ["澳洲"], en: "Australia", enAliases: [] },
    { code: "SG", alpha3: "SGP", dial: "+65", zh: "新加坡", zhAliases: [], en: "Singapore", enAliases: [] },
    { code: "KR", alpha3: "KOR", dial: "+82", zh: "韩国", zhAliases: ["大韩民国"], en: "South Korea", enAliases: ["Korea", "Republic of Korea", "Korea, South"] },
    { code: "DE", alpha3: "DEU", dial: "+49", zh: "德国", zhAliases: [], en: "Germany", enAliases: ["Deutschland"] },
    { code: "FR", alpha3: "FRA", dial: "+33", zh: "法国", zhAliases: [], en: "France", enAliases: [] },
    { code: "NZ", alpha3: "NZL", dial: "+64", zh: "新西兰", zhAliases: [], en: "New Zealand", enAliases: [] },
    { code: "MY", alpha3: "MYS", dial: "+60", zh: "马来西亚", zhAliases: [], en: "Malaysia", enAliases: [] },
    { code: "TH", alpha3: "THA", dial: "+66", zh: "泰国", zhAliases: [], en: "Thailand", enAliases: [] },
    { code: "IT", alpha3: "ITA", dial: "+39", zh: "意大利", zhAliases: [], en: "Italy", enAliases: ["Italia"] },
    { code: "ES", alpha3: "ESP", dial: "+34", zh: "西班牙", zhAliases: [], en: "Spain", enAliases: ["España"] },
    { code: "NL", alpha3: "NLD", dial: "+31", zh: "荷兰", zhAliases: [], en: "Netherlands", enAliases: ["Holland", "The Netherlands"] },
    { code: "CH", alpha3: "CHE", dial: "+41", zh: "瑞士", zhAliases: [], en: "Switzerland", enAliases: [] }
  ];

  /* ===== 中国 34 省级行政区中英对照 ===== */
  const CN_PROVINCES = [
    { zh: "北京市", shortZh: "北京", en: "Beijing", code: "BJ", isMunicipality: true },
    { zh: "天津市", shortZh: "天津", en: "Tianjin", code: "TJ", isMunicipality: true },
    { zh: "上海市", shortZh: "上海", en: "Shanghai", code: "SH", isMunicipality: true },
    { zh: "重庆市", shortZh: "重庆", en: "Chongqing", code: "CQ", isMunicipality: true },
    { zh: "河北省", shortZh: "河北", en: "Hebei", code: "HE" },
    { zh: "山西省", shortZh: "山西", en: "Shanxi", code: "SX" },
    { zh: "辽宁省", shortZh: "辽宁", en: "Liaoning", code: "LN" },
    { zh: "吉林省", shortZh: "吉林", en: "Jilin", code: "JL" },
    { zh: "黑龙江省", shortZh: "黑龙江", en: "Heilongjiang", code: "HL" },
    { zh: "江苏省", shortZh: "江苏", en: "Jiangsu", code: "JS" },
    { zh: "浙江省", shortZh: "浙江", en: "Zhejiang", code: "ZJ" },
    { zh: "安徽省", shortZh: "安徽", en: "Anhui", code: "AH" },
    { zh: "福建省", shortZh: "福建", en: "Fujian", code: "FJ" },
    { zh: "江西省", shortZh: "江西", en: "Jiangxi", code: "JX" },
    { zh: "山东省", shortZh: "山东", en: "Shandong", code: "SD" },
    { zh: "河南省", shortZh: "河南", en: "Henan", code: "HA" },
    { zh: "湖北省", shortZh: "湖北", en: "Hubei", code: "HB" },
    { zh: "湖南省", shortZh: "湖南", en: "Hunan", code: "HN" },
    { zh: "广东省", shortZh: "广东", en: "Guangdong", code: "GD" },
    { zh: "海南省", shortZh: "海南", en: "Hainan", code: "HI" },
    { zh: "四川省", shortZh: "四川", en: "Sichuan", code: "SC" },
    { zh: "贵州省", shortZh: "贵州", en: "Guizhou", code: "GZ" },
    { zh: "云南省", shortZh: "云南", en: "Yunnan", code: "YN" },
    { zh: "陕西省", shortZh: "陕西", en: "Shaanxi", code: "SN" },
    { zh: "甘肃省", shortZh: "甘肃", en: "Gansu", code: "GS" },
    { zh: "青海省", shortZh: "青海", en: "Qinghai", code: "QH" },
    { zh: "内蒙古自治区", shortZh: "内蒙古", en: "Inner Mongolia", code: "NM" },
    { zh: "广西壮族自治区", shortZh: "广西", en: "Guangxi", code: "GX" },
    { zh: "西藏自治区", shortZh: "西藏", en: "Tibet", code: "XZ" },
    { zh: "宁夏回族自治区", shortZh: "宁夏", en: "Ningxia", code: "NX" },
    { zh: "新疆维吾尔自治区", shortZh: "新疆", en: "Xinjiang", code: "XJ" },
    { zh: "香港特别行政区", shortZh: "香港", en: "Hong Kong", code: "HK", isMunicipality: true },
    { zh: "澳门特别行政区", shortZh: "澳门", en: "Macao", code: "MO", isMunicipality: true },
    { zh: "台湾省", shortZh: "台湾", en: "Taiwan", code: "TW" }
  ];

  /* ===== 美国 50 州 + 哥伦比亚特区中英对照 ===== */
  const US_STATES = [
    { code: "AL", en: "Alabama", zh: "亚拉巴马州" },
    { code: "AK", en: "Alaska", zh: "阿拉斯加州" },
    { code: "AZ", en: "Arizona", zh: "亚利桑那州" },
    { code: "AR", en: "Arkansas", zh: "阿肯色州" },
    { code: "CA", en: "California", zh: "加利福尼亚州" },
    { code: "CO", en: "Colorado", zh: "科罗拉多州" },
    { code: "CT", en: "Connecticut", zh: "康涅狄格州" },
    { code: "DE", en: "Delaware", zh: "特拉华州" },
    { code: "DC", en: "District of Columbia", zh: "华盛顿哥伦比亚特区" },
    { code: "FL", en: "Florida", zh: "佛罗里达州" },
    { code: "GA", en: "Georgia", zh: "佐治亚州" },
    { code: "HI", en: "Hawaii", zh: "夏威夷州" },
    { code: "ID", en: "Idaho", zh: "爱达荷州" },
    { code: "IL", en: "Illinois", zh: "伊利诺伊州" },
    { code: "IN", en: "Indiana", zh: "印第安纳州" },
    { code: "IA", en: "Iowa", zh: "艾奥瓦州" },
    { code: "KS", en: "Kansas", zh: "堪萨斯州" },
    { code: "KY", en: "Kentucky", zh: "肯塔基州" },
    { code: "LA", en: "Louisiana", zh: "路易斯安那州" },
    { code: "ME", en: "Maine", zh: "缅因州" },
    { code: "MD", en: "Maryland", zh: "马里兰州" },
    { code: "MA", en: "Massachusetts", zh: "马萨诸塞州" },
    { code: "MI", en: "Michigan", zh: "密歇根州" },
    { code: "MN", en: "Minnesota", zh: "明尼苏达州" },
    { code: "MS", en: "Mississippi", zh: "密西西比州" },
    { code: "MO", en: "Missouri", zh: "密苏里州" },
    { code: "MT", en: "Montana", zh: "蒙大拿州" },
    { code: "NE", en: "Nebraska", zh: "内布拉斯加州" },
    { code: "NV", en: "Nevada", zh: "内华达州" },
    { code: "NH", en: "New Hampshire", zh: "新罕布什尔州" },
    { code: "NJ", en: "New Jersey", zh: "新泽西州" },
    { code: "NM", en: "New Mexico", zh: "新墨西哥州" },
    { code: "NY", en: "New York", zh: "纽约州" },
    { code: "NC", en: "North Carolina", zh: "北卡罗来纳州" },
    { code: "ND", en: "North Dakota", zh: "北达科他州" },
    { code: "OH", en: "Ohio", zh: "俄亥俄州" },
    { code: "OK", en: "Oklahoma", zh: "俄克拉荷马州" },
    { code: "OR", en: "Oregon", zh: "俄勒冈州" },
    { code: "PA", en: "Pennsylvania", zh: "宾夕法尼亚州" },
    { code: "RI", en: "Rhode Island", zh: "罗得岛州" },
    { code: "SC", en: "South Carolina", zh: "南卡罗来纳州" },
    { code: "SD", en: "South Dakota", zh: "南达科他州" },
    { code: "TN", en: "Tennessee", zh: "田纳西州" },
    { code: "TX", en: "Texas", zh: "得克萨斯州" },
    { code: "UT", en: "Utah", zh: "犹他州" },
    { code: "VT", en: "Vermont", zh: "佛蒙特州" },
    { code: "VA", en: "Virginia", zh: "弗吉尼亚州" },
    { code: "WA", en: "Washington", zh: "华盛顿州" },
    { code: "WV", en: "West Virginia", zh: "西弗吉尼亚州" },
    { code: "WI", en: "Wisconsin", zh: "威斯康星州" },
    { code: "WY", en: "Wyoming", zh: "怀俄明州" }
  ];

  /* ===== 日本 47 都道府县中/日/英对照 ===== */
  const JP_PREFECTURES = [
    { code: "JP-01", zh: "北海道", ja: "北海道", shortZh: "北海道", en: "Hokkaido", enAliases: ["Hokkaido Prefecture"] },
    { code: "JP-02", zh: "青森县", ja: "青森県", shortZh: "青森", en: "Aomori", enAliases: ["Aomori-ken", "Aomori Prefecture"] },
    { code: "JP-03", zh: "岩手县", ja: "岩手県", shortZh: "岩手", en: "Iwate", enAliases: ["Iwate-ken", "Iwate Prefecture"] },
    { code: "JP-04", zh: "宫城县", ja: "宮城県", shortZh: "宫城", en: "Miyagi", enAliases: ["Miyagi-ken", "Miyagi Prefecture"] },
    { code: "JP-05", zh: "秋田县", ja: "秋田県", shortZh: "秋田", en: "Akita", enAliases: ["Akita-ken", "Akita Prefecture"] },
    { code: "JP-06", zh: "山形县", ja: "山形県", shortZh: "山形", en: "Yamagata", enAliases: ["Yamagata-ken", "Yamagata Prefecture"] },
    { code: "JP-07", zh: "福岛县", ja: "福島県", shortZh: "福岛", en: "Fukushima", enAliases: ["Fukushima-ken", "Fukushima Prefecture"] },
    { code: "JP-08", zh: "茨城县", ja: "茨城県", shortZh: "茨城", en: "Ibaraki", enAliases: ["Ibaraki-ken", "Ibaraki Prefecture"] },
    { code: "JP-09", zh: "栃木县", ja: "栃木県", shortZh: "栃木", en: "Tochigi", enAliases: ["Tochigi-ken", "Tochigi Prefecture"] },
    { code: "JP-10", zh: "群马县", ja: "群馬県", shortZh: "群马", en: "Gunma", enAliases: ["Gunma-ken", "Gunma Prefecture"] },
    { code: "JP-11", zh: "埼玉县", ja: "埼玉県", shortZh: "埼玉", en: "Saitama", enAliases: ["Saitama-ken", "Saitama Prefecture"] },
    { code: "JP-12", zh: "千叶县", ja: "千葉県", shortZh: "千叶", en: "Chiba", enAliases: ["Chiba-ken", "Chiba Prefecture"] },
    { code: "JP-13", zh: "东京都", ja: "東京都", shortZh: "东京", en: "Tokyo", enAliases: ["Tokyo-to", "Tokyo Prefecture", "Tokyo Metropolis"] },
    { code: "JP-14", zh: "神奈川县", ja: "神奈川県", shortZh: "神奈川", en: "Kanagawa", enAliases: ["Kanagawa-ken", "Kanagawa Prefecture"] },
    { code: "JP-15", zh: "新潟县", ja: "新潟県", shortZh: "新潟", en: "Niigata", enAliases: ["Niigata-ken", "Niigata Prefecture"] },
    { code: "JP-16", zh: "富山县", ja: "富山県", shortZh: "富山", en: "Toyama", enAliases: ["Toyama-ken", "Toyama Prefecture"] },
    { code: "JP-17", zh: "石川县", ja: "石川県", shortZh: "石川", en: "Ishikawa", enAliases: ["Ishikawa-ken", "Ishikawa Prefecture"] },
    { code: "JP-18", zh: "福井县", ja: "福井県", shortZh: "福井", en: "Fukui", enAliases: ["Fukui-ken", "Fukui Prefecture"] },
    { code: "JP-19", zh: "山梨县", ja: "山梨県", shortZh: "山梨", en: "Yamanashi", enAliases: ["Yamanashi-ken", "Yamanashi Prefecture"] },
    { code: "JP-20", zh: "长野县", ja: "長野県", shortZh: "长野", en: "Nagano", enAliases: ["Nagano-ken", "Nagano Prefecture"] },
    { code: "JP-21", zh: "岐阜县", ja: "岐阜県", shortZh: "岐阜", en: "Gifu", enAliases: ["Gifu-ken", "Gifu Prefecture"] },
    { code: "JP-22", zh: "静冈县", ja: "静岡県", shortZh: "静冈", en: "Shizuoka", enAliases: ["Shizuoka-ken", "Shizuoka Prefecture"] },
    { code: "JP-23", zh: "爱知县", ja: "愛知県", shortZh: "爱知", en: "Aichi", enAliases: ["Aichi-ken", "Aichi Prefecture"] },
    { code: "JP-24", zh: "三重县", ja: "三重県", shortZh: "三重", en: "Mie", enAliases: ["Mie-ken", "Mie Prefecture"] },
    { code: "JP-25", zh: "滋贺县", ja: "滋賀県", shortZh: "滋贺", en: "Shiga", enAliases: ["Shiga-ken", "Shiga Prefecture"] },
    { code: "JP-26", zh: "京都府", ja: "京都府", shortZh: "京都", en: "Kyoto", enAliases: ["Kyoto-fu", "Kyoto Prefecture"] },
    { code: "JP-27", zh: "大阪府", ja: "大阪府", shortZh: "大阪", en: "Osaka", enAliases: ["Osaka-fu", "Osaka Prefecture"] },
    { code: "JP-28", zh: "兵库县", ja: "兵庫県", shortZh: "兵库", en: "Hyogo", enAliases: ["Hyogo-ken", "Hyogo Prefecture"] },
    { code: "JP-29", zh: "奈良县", ja: "奈良県", shortZh: "奈良", en: "Nara", enAliases: ["Nara-ken", "Nara Prefecture"] },
    { code: "JP-30", zh: "和歌山县", ja: "和歌山県", shortZh: "和歌山", en: "Wakayama", enAliases: ["Wakayama-ken", "Wakayama Prefecture"] },
    { code: "JP-31", zh: "鸟取县", ja: "鳥取県", shortZh: "鸟取", en: "Tottori", enAliases: ["Tottori-ken", "Tottori Prefecture"] },
    { code: "JP-32", zh: "岛根县", ja: "島根県", shortZh: "岛根", en: "Shimane", enAliases: ["Shimane-ken", "Shimane Prefecture"] },
    { code: "JP-33", zh: "冈山县", ja: "岡山県", shortZh: "冈山", en: "Okayama", enAliases: ["Okayama-ken", "Okayama Prefecture"] },
    { code: "JP-34", zh: "广岛县", ja: "広島県", shortZh: "广岛", en: "Hiroshima", enAliases: ["Hiroshima-ken", "Hiroshima Prefecture"] },
    { code: "JP-35", zh: "山口县", ja: "山口県", shortZh: "山口", en: "Yamaguchi", enAliases: ["Yamaguchi-ken", "Yamaguchi Prefecture"] },
    { code: "JP-36", zh: "德岛县", ja: "徳島県", shortZh: "德岛", en: "Tokushima", enAliases: ["Tokushima-ken", "Tokushima Prefecture"] },
    { code: "JP-37", zh: "香川县", ja: "香川県", shortZh: "香川", en: "Kagawa", enAliases: ["Kagawa-ken", "Kagawa Prefecture"] },
    { code: "JP-38", zh: "爱媛县", ja: "愛媛県", shortZh: "爱媛", en: "Ehime", enAliases: ["Ehime-ken", "Ehime Prefecture"] },
    { code: "JP-39", zh: "高知县", ja: "高知県", shortZh: "高知", en: "Kochi", enAliases: ["Kochi-ken", "Kochi Prefecture"] },
    { code: "JP-40", zh: "福冈县", ja: "福岡県", shortZh: "福冈", en: "Fukuoka", enAliases: ["Fukuoka-ken", "Fukuoka Prefecture"] },
    { code: "JP-41", zh: "佐贺县", ja: "佐賀県", shortZh: "佐贺", en: "Saga", enAliases: ["Saga-ken", "Saga Prefecture"] },
    { code: "JP-42", zh: "长崎县", ja: "長崎県", shortZh: "长崎", en: "Nagasaki", enAliases: ["Nagasaki-ken", "Nagasaki Prefecture"] },
    { code: "JP-43", zh: "熊本县", ja: "熊本県", shortZh: "熊本", en: "Kumamoto", enAliases: ["Kumamoto-ken", "Kumamoto Prefecture"] },
    { code: "JP-44", zh: "大分县", ja: "大分県", shortZh: "大分", en: "Oita", enAliases: ["Oita-ken", "Oita Prefecture"] },
    { code: "JP-45", zh: "宫崎县", ja: "宮崎県", shortZh: "宫崎", en: "Miyazaki", enAliases: ["Miyazaki-ken", "Miyazaki Prefecture"] },
    { code: "JP-46", zh: "鹿儿岛县", ja: "鹿児島県", shortZh: "鹿儿岛", en: "Kagoshima", enAliases: ["Kagoshima-ken", "Kagoshima Prefecture"] },
    { code: "JP-47", zh: "冲绳县", ja: "沖縄県", shortZh: "冲绳", en: "Okinawa", enAliases: ["Okinawa-ken", "Okinawa Prefecture"] }
  ];

  /* ===== 中国台湾 22 县市中/繁/英对照 ===== */
  const TW_REGIONS = [
    { code: "TW-TPE", zh: "台北市", tradZh: "臺北市", shortZh: "台北", en: "Taipei", enAliases: ["Taipei City"], isMunicipality: true },
    { code: "TW-NWT", zh: "新北市", tradZh: "新北市", shortZh: "新北", en: "New Taipei", enAliases: ["New Taipei City"], isMunicipality: true },
    { code: "TW-TAO", zh: "桃园市", tradZh: "桃園市", shortZh: "桃园", en: "Taoyuan", enAliases: ["Taoyuan City"], isMunicipality: true },
    { code: "TW-TXG", zh: "台中市", tradZh: "臺中市", shortZh: "台中", en: "Taichung", enAliases: ["Taichung City"], isMunicipality: true },
    { code: "TW-TNN", zh: "台南市", tradZh: "臺南市", shortZh: "台南", en: "Tainan", enAliases: ["Tainan City"], isMunicipality: true },
    { code: "TW-KHH", zh: "高雄市", tradZh: "高雄市", shortZh: "高雄", en: "Kaohsiung", enAliases: ["Kaohsiung City"], isMunicipality: true },
    { code: "TW-KEE", zh: "基隆市", tradZh: "基隆市", shortZh: "基隆", en: "Keelung", enAliases: ["Keelung City"], isMunicipality: true },
    { code: "TW-HSZ", zh: "新竹市", tradZh: "新竹市", shortZh: "新竹市", en: "Hsinchu City", enAliases: ["Hsinchu"], isMunicipality: true },
    { code: "TW-CYI", zh: "嘉义市", tradZh: "嘉義市", shortZh: "嘉义市", en: "Chiayi City", enAliases: ["Chiayi"], isMunicipality: true },
    { code: "TW-HSQ", zh: "新竹县", tradZh: "新竹縣", shortZh: "新竹", en: "Hsinchu County", enAliases: ["Hsinchu"] },
    { code: "TW-MIA", zh: "苗栗县", tradZh: "苗栗縣", shortZh: "苗栗", en: "Miaoli", enAliases: ["Miaoli County"] },
    { code: "TW-CHA", zh: "彰化县", tradZh: "彰化縣", shortZh: "彰化", en: "Changhua", enAliases: ["Changhua County"] },
    { code: "TW-NAN", zh: "南投县", tradZh: "南投縣", shortZh: "南投", en: "Nantou", enAliases: ["Nantou County"] },
    { code: "TW-YUN", zh: "云林县", tradZh: "雲林縣", shortZh: "云林", en: "Yunlin", enAliases: ["Yunlin County"] },
    { code: "TW-CYQ", zh: "嘉义县", tradZh: "嘉義縣", shortZh: "嘉义", en: "Chiayi County", enAliases: ["Chiayi"] },
    { code: "TW-PIF", zh: "屏东县", tradZh: "屏東縣", shortZh: "屏东", en: "Pingtung", enAliases: ["Pingtung County"] },
    { code: "TW-ILA", zh: "宜兰县", tradZh: "宜蘭縣", shortZh: "宜兰", en: "Yilan", enAliases: ["Yilan County"] },
    { code: "TW-HUA", zh: "花莲县", tradZh: "花蓮縣", shortZh: "花莲", en: "Hualien", enAliases: ["Hualien County"] },
    { code: "TW-TTT", zh: "台东县", tradZh: "臺東縣", shortZh: "台东", en: "Taitung", enAliases: ["Taitung County"] },
    { code: "TW-PEN", zh: "澎湖县", tradZh: "澎湖縣", shortZh: "澎湖", en: "Penghu", enAliases: ["Penghu County"] },
    { code: "TW-KIN", zh: "金门县", tradZh: "金門縣", shortZh: "金门", en: "Kinmen", enAliases: ["Kinmen County"] },
    { code: "TW-LIE", zh: "连江县", tradZh: "連江縣", shortZh: "连江", en: "Lienchiang", enAliases: ["Lienchiang County", "Matsu"] }
  ];

  /* ===== 内置三套地区预设模板（日本、台湾、美国免税州） ===== */
  const PRESET_ADDRESS_TEMPLATES = [
    {
      presetId: "jp-tokyo",
      fixedProfileId: "preset_jp_tokyo",
      shortTitle: "日本 · 东京",
      badge: "JP",
      description: "东京都千代田区标准双语地址，邮编 100-0004，可按需修改姓名、邮箱与电话",
      profile: {
        label: "日本 · 东京都",
        phoneCountryCode: "+81",
        phone: "03-5555-0192",
        email: "",
        postalCode: "100-0004",
        zh: {
          fullName: "佐藤健二",
          lastName: "佐藤",
          firstName: "健二",
          company: "",
          country: "日本",
          province: "东京都",
          city: "千代田区",
          district: "",
          street1: "大手町1-6-1",
          street2: "302室"
        },
        en: {
          fullName: "Kenji Sato",
          firstName: "Kenji",
          lastName: "Sato",
          company: "",
          country: "Japan",
          province: "Tokyo",
          city: "Chiyoda-ku",
          district: "",
          street1: "1-6-1 Otemachi",
          street2: "Room 302"
        }
      }
    },
    {
      presetId: "tw-taipei",
      fixedProfileId: "preset_tw_taipei",
      shortTitle: "台湾 · 台北",
      badge: "TW",
      description: "台北市信义区标准双语地址，邮编 110，可按需修改姓名、邮箱与电话",
      profile: {
        label: "台湾 · 台北市",
        phoneCountryCode: "+886",
        phone: "0900-555-123",
        email: "",
        postalCode: "110",
        zh: {
          fullName: "林志明",
          lastName: "林",
          firstName: "志明",
          company: "",
          country: "中国台湾",
          province: "台北市",
          city: "台北市",
          district: "信义区",
          street1: "松仁路100号",
          street2: "6楼"
        },
        en: {
          fullName: "Zhiming Lin",
          firstName: "Zhiming",
          lastName: "Lin",
          company: "",
          country: "Taiwan",
          province: "Taipei",
          city: "Taipei",
          district: "Xinyi District",
          street1: "No. 100, Songren Rd.",
          street2: "6F"
        }
      }
    },
    {
      presetId: "us-tax-free",
      fixedProfileId: "preset_us_tax_free",
      shortTitle: "美国免税 · 俄勒冈",
      badge: "US 0%税",
      description: "美国俄勒冈州（OR）全州 0% 消费税地址，邮编 97205，可按需修改姓名、邮箱与电话",
      profile: {
        label: "美国免税 · 俄勒冈",
        phoneCountryCode: "+1",
        phone: "503-555-0148",
        email: "",
        postalCode: "97205",
        zh: {
          fullName: "陈明",
          lastName: "陈",
          firstName: "明",
          company: "",
          country: "美国",
          province: "俄勒冈州",
          city: "波特兰",
          district: "",
          street1: "1000 SW Broadway",
          street2: "Suite 400"
        },
        en: {
          fullName: "Alex Chen",
          firstName: "Alex",
          lastName: "Chen",
          company: "",
          country: "United States",
          province: "Oregon",
          city: "Portland",
          district: "",
          street1: "1000 SW Broadway",
          street2: "Suite 400"
        }
      }
    }
  ];

  const CJK_EQUIV_MAP = {
    "東": "东", "臺": "台", "灣": "湾", "國": "国", "區": "区", "縣": "县", "県": "县",
    "義": "义", "門": "门", "廣": "广", "島": "岛", "岡": "冈", "愛": "爱", "濱": "滨",
    "澤": "泽", "靜": "静", "長": "长", "華": "华", "陽": "阳", "萬": "万", "龍": "龙",
    "雲": "云", "關": "关", "馬": "马", "慶": "庆", "漢": "汉", "濟": "济", "鄭": "郑",
    "遼": "辽", "寧": "宁", "蘇": "苏", "陝": "陕", "烏": "乌", "魯": "鲁", "齊": "齐",
    "園": "园", "蓮": "莲", "蘭": "兰", "頭": "头", "號": "号", "樓": "楼", "宮": "宫",
    "葉": "叶", "賀": "贺", "庫": "库", "鳥": "鸟", "德": "德", "兒": "儿", "沖": "冲",
    "縄": "绳", "繩": "绳", "鄉": "乡", "鎮": "镇", "連": "连", "屏": "屏", "內": "内"
  };

  function toSimplifiedCjk(str) {
    return String(str ?? "").replace(/[\u4e00-\u9fff]/g, ch => CJK_EQUIV_MAP[ch] || ch);
  }

  const COMPOUND_SURNAMES = new Set([
    "欧阳", "司马", "上官", "诸葛", "东方", "司徒", "皇甫", "慕容",
    "夏侯", "令狐", "公孙", "宇文", "长孙", "端木", "轩辕", "南宫",
    "独孤", "尉迟", "赫连", "呼延", "太史", "申屠", "司空", "仲孙"
  ]);

  function cleanStr(val) {
    return String(val ?? "").replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/\s+/g, " ").trim();
  }

  function normKey(val) {
    return toSimplifiedCjk(cleanStr(val)).toLowerCase().replace(/[.,'"()（）\-\s_]/g, "");
  }

  function stripCnRegionSuffix(val) {
    return toSimplifiedCjk(cleanStr(val)).replace(/(特别行政区|壮族自治区|维吾尔自治区|回族自治区|自治区|省|市|地区|自治州|盟|区|县|旗|都|府|道|乡|镇)$/, "");
  }

  /* ===== 地理名称查找与中英互译 ===== */
  function findCountry(raw) {
    const cleaned = cleanStr(raw);
    if (!cleaned) return null;
    const key = normKey(cleaned);
    const upper = cleaned.toUpperCase();
    for (const c of COUNTRIES) {
      if (upper === c.code || upper === c.alpha3) return c;
      if (normKey(c.zh) === key || normKey(c.en) === key) return c;
      if (c.zhAliases.some(a => normKey(a) === key)) return c;
      if (c.enAliases.some(a => normKey(a) === key)) return c;
    }
    return null;
  }

  function findCnProvince(raw) {
    const cleaned = cleanStr(raw);
    if (!cleaned) return null;
    const key = normKey(cleaned);
    const stripped = normKey(stripCnRegionSuffix(cleaned));
    const upper = cleaned.toUpperCase();
    for (const p of CN_PROVINCES) {
      if (normKey(p.zh) === key || normKey(p.shortZh) === key || normKey(p.shortZh) === stripped) return p;
      if (normKey(p.en) === key || normKey(p.en + "province") === key || normKey(p.en + "city") === key || normKey(p.en + "shi") === key) return p;
      if (upper === p.code && cleaned.length === 2) return p;
    }
    return null;
  }

  function findUsState(raw) {
    const cleaned = cleanStr(raw);
    if (!cleaned) return null;
    const key = normKey(cleaned);
    const strippedZh = normKey(cleaned.replace(/州$/, ""));
    const upper = cleaned.toUpperCase();
    for (const s of US_STATES) {
      if (upper === s.code) return s;
      if (normKey(s.en) === key || normKey(s.zh) === key || normKey(s.zh.replace(/州$/, "")) === strippedZh) return s;
    }
    return null;
  }

  function findJpPrefecture(raw) {
    const cleaned = cleanStr(raw);
    if (!cleaned) return null;
    const key = normKey(cleaned);
    const stripped = normKey(stripCnRegionSuffix(cleaned));
    const upper = cleaned.toUpperCase();
    for (const pref of JP_PREFECTURES) {
      if (upper === pref.code) return pref;
      if (normKey(pref.zh) === key || normKey(pref.ja) === key || normKey(pref.shortZh) === key) return pref;
      if (stripped && stripped.length >= 2 && normKey(pref.shortZh) === stripped) return pref;
      if (normKey(pref.en) === key) return pref;
      if (pref.enAliases.some(a => normKey(a) === key)) return pref;
    }
    return null;
  }

  function findTwRegion(raw) {
    const cleaned = cleanStr(raw);
    if (!cleaned) return null;
    const key = normKey(cleaned);
    const stripped = normKey(stripCnRegionSuffix(cleaned));
    const upper = cleaned.toUpperCase();
    for (const reg of TW_REGIONS) {
      if (upper === reg.code || (upper.length === 3 && upper === reg.code.slice(3))) return reg;
      if (normKey(reg.zh) === key || normKey(reg.tradZh) === key || normKey(reg.shortZh) === key) return reg;
      if (stripped && stripped.length >= 2 && normKey(reg.shortZh) === stripped) return reg;
      if (normKey(reg.en) === key) return reg;
      if (reg.enAliases.some(a => normKey(a) === key)) return reg;
    }
    return null;
  }

  function findRegion(raw, countryCode) {
    const cc = cleanStr(countryCode).toUpperCase();
    if (cc === "US" || cc === "USA") {
      return findUsState(raw) || findCnProvince(raw) || findJpPrefecture(raw) || findTwRegion(raw);
    }
    if (cc === "JP" || cc === "JPN") {
      return findJpPrefecture(raw) || findCnProvince(raw) || findUsState(raw) || findTwRegion(raw);
    }
    if (cc === "TW" || cc === "TWN") {
      return findTwRegion(raw) || findCnProvince(raw) || findUsState(raw) || findJpPrefecture(raw);
    }
    if (cc === "CN" || cc === "CHN") {
      return findCnProvince(raw) || findTwRegion(raw) || findUsState(raw) || findJpPrefecture(raw);
    }
    return findCnProvince(raw) || findUsState(raw) || findJpPrefecture(raw) || findTwRegion(raw);
  }

  function translateCountry(raw, targetLang) {
    const match = findCountry(raw);
    if (!match) return "";
    return targetLang === "en" ? match.en : match.zh;
  }

  function translateRegion(raw, targetLang, countryCode) {
    const match = findRegion(raw, countryCode);
    if (!match) return "";
    return targetLang === "en" ? match.en : match.zh;
  }

  /* ===== 姓名拆合 ===== */
  function splitChineseName(fullName) {
    const name = cleanStr(fullName);
    if (!name || !/^[\u4e00-\u9fff·]{2,8}$/.test(name)) {
      return { lastName: "", firstName: "" };
    }
    if (name.includes("·")) {
      const parts = name.split("·");
      return { firstName: parts[0], lastName: parts.slice(1).join("·") };
    }
    if (name.length >= 3 && COMPOUND_SURNAMES.has(name.slice(0, 2))) {
      return { lastName: name.slice(0, 2), firstName: name.slice(2) };
    }
    return { lastName: name.slice(0, 1), firstName: name.slice(1) };
  }

  function splitEnglishName(fullName) {
    const name = cleanStr(fullName);
    if (!name) return { firstName: "", lastName: "" };
    if (name.includes(",")) {
      const [last, ...rest] = name.split(",").map(s => cleanStr(s)).filter(Boolean);
      return { firstName: rest.join(" "), lastName: last || "" };
    }
    const parts = name.split(/\s+/).filter(Boolean);
    if (parts.length === 1) return { firstName: parts[0], lastName: "" };
    return {
      firstName: parts.slice(0, -1).join(" "),
      lastName: parts[parts.length - 1]
    };
  }

  /* ===== 档案数据结构与归一化 ===== */
  function createEmptyLangBlock() {
    return {
      fullName: "",
      firstName: "",
      lastName: "",
      company: "",
      country: "",
      province: "",
      city: "",
      district: "",
      street1: "",
      street2: ""
    };
  }

  function createEmptyProfile(label = "新地址") {
    return {
      id: "addr_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7),
      label: cleanStr(label) || "新地址",
      isDefault: false,
      updatedAt: Date.now(),
      phone: "",
      phoneCountryCode: "+86",
      email: "",
      postalCode: "",
      zh: createEmptyLangBlock(),
      en: createEmptyLangBlock()
    };
  }

  function normalizeLangBlock(raw, lang) {
    const src = raw && typeof raw === "object" ? raw : {};
    const out = {
      fullName: cleanStr(src.fullName),
      firstName: cleanStr(src.firstName),
      lastName: cleanStr(src.lastName),
      company: cleanStr(src.company),
      country: cleanStr(src.country),
      province: cleanStr(src.province),
      city: cleanStr(src.city),
      district: cleanStr(src.district),
      street1: cleanStr(src.street1),
      street2: cleanStr(src.street2)
    };
    if (lang === "zh") {
      if (!out.fullName && (out.lastName || out.firstName)) {
        out.fullName = `${out.lastName}${out.firstName}`;
      } else if (out.fullName && !out.lastName && !out.firstName) {
        const sp = splitChineseName(out.fullName);
        out.lastName = sp.lastName;
        out.firstName = sp.firstName;
      }
    } else {
      if (!out.fullName && (out.firstName || out.lastName)) {
        out.fullName = [out.firstName, out.lastName].filter(Boolean).join(" ");
      } else if (out.fullName && !out.firstName && !out.lastName) {
        const sp = splitEnglishName(out.fullName);
        out.firstName = sp.firstName;
        out.lastName = sp.lastName;
      }
    }
    return out;
  }

  function normalizeProfile(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const base = createEmptyProfile(src.label || "常用地址");
    const zh = normalizeLangBlock(src.zh, "zh");
    const en = normalizeLangBlock(src.en, "en");
    let dial = cleanStr(src.phoneCountryCode);
    if (dial && !dial.startsWith("+") && /^\d{1,4}$/.test(dial)) {
      dial = "+" + dial;
    }
    if (!dial) {
      const c = findCountry(en.country || zh.country);
      dial = c?.dial || "+86";
    }
    return {
      id: cleanStr(src.id) || base.id,
      label: cleanStr(src.label) || "常用地址",
      presetId: cleanStr(src.presetId),
      isDefault: Boolean(src.isDefault),
      updatedAt: Number(src.updatedAt) || Date.now(),
      phone: cleanStr(src.phone),
      phoneCountryCode: dial,
      email: cleanStr(src.email),
      postalCode: cleanStr(src.postalCode),
      zh,
      en
    };
  }

  function normalizeProfiles(list) {
    if (!Array.isArray(list)) return [];
    const seenIds = new Set();
    const out = [];
    for (const raw of list) {
      if (!raw) continue;
      const item = normalizeProfile(raw);
      if (seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      out.push(item);
    }
    if (out.length && !out.some(p => p.isDefault)) {
      out[0].isDefault = true;
    }
    let seenDefault = false;
    for (const p of out) {
      if (p.isDefault) {
        if (seenDefault) p.isDefault = false;
        seenDefault = true;
      }
    }
    return out;
  }

  function getPresetTemplates() {
    return PRESET_ADDRESS_TEMPLATES.map(tpl => ({
      presetId: tpl.presetId,
      fixedProfileId: tpl.fixedProfileId,
      shortTitle: tpl.shortTitle,
      badge: tpl.badge,
      description: tpl.description,
      profile: normalizeProfile({
        ...tpl.profile,
        id: tpl.fixedProfileId,
        presetId: tpl.presetId,
        isDefault: false,
        zh: { ...tpl.profile.zh },
        en: { ...tpl.profile.en }
      })
    }));
  }

  function createProfileFromPreset(presetId, { useFixedId = false, isDefault = false, existingProfiles = [] } = {}) {
    const tpl = PRESET_ADDRESS_TEMPLATES.find(item => item.presetId === presetId);
    if (!tpl) return null;
    let label = tpl.profile.label;
    if (!useFixedId && Array.isArray(existingProfiles) && existingProfiles.length) {
      const existingLabels = new Set(existingProfiles.map(p => cleanStr(p?.label)));
      if (existingLabels.has(label)) {
        let seq = 2;
        while (existingLabels.has(`${label} ${seq}`)) seq++;
        label = `${label} ${seq}`;
      }
    }
    return normalizeProfile({
      ...tpl.profile,
      id: useFixedId ? tpl.fixedProfileId : createEmptyProfile(label).id,
      label,
      presetId: tpl.presetId,
      isDefault: Boolean(isDefault),
      updatedAt: Date.now(),
      zh: { ...tpl.profile.zh },
      en: { ...tpl.profile.en }
    });
  }

  function seedPresetProfiles(existingProfiles, seededPresetIds) {
    const current = normalizeProfiles(existingProfiles);
    const seededSet = new Set(
      Array.isArray(seededPresetIds) ? seededPresetIds.map(cleanStr).filter(Boolean) : []
    );
    const existingIds = new Set(current.map(p => p.id));
    const existingPresetIds = new Set(current.map(p => p.presetId).filter(Boolean));

    const toAppend = [];
    let seededChanged = false;

    for (const tpl of PRESET_ADDRESS_TEMPLATES) {
      if (seededSet.has(tpl.presetId)) continue;
      seededSet.add(tpl.presetId);
      seededChanged = true;

      if (existingIds.has(tpl.fixedProfileId) || existingPresetIds.has(tpl.presetId)) {
        continue;
      }
      const created = createProfileFromPreset(tpl.presetId, {
        useFixedId: true,
        isDefault: current.length === 0 && toAppend.length === 0
      });
      if (created) {
        toAppend.push(created);
        existingIds.add(created.id);
        existingPresetIds.add(created.presetId);
      }
    }

    const merged = toAppend.length ? normalizeProfiles([...current, ...toAppend]) : current;
    return {
      changed: toAppend.length > 0 || seededChanged,
      profilesChanged: toAppend.length > 0,
      addedCount: toAppend.length,
      profiles: merged,
      seededPresetIds: [...seededSet]
    };
  }

  function normalizeSettings(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const languageMode = ["auto", "zh", "en"].includes(src.languageMode) ? src.languageMode : "auto";
    const ignoredSites = Array.isArray(src.ignoredSites)
      ? [...new Set(src.ignoredSites.map(s => cleanStr(s).toLowerCase()).filter(Boolean))]
      : [];
    return {
      enabled: src.enabled !== false,
      showFloatingBar: src.showFloatingBar !== false,
      autoFillSilent: Boolean(src.autoFillSilent),
      overwriteFilled: Boolean(src.overwriteFilled),
      languageMode,
      ignoredSites
    };
  }

  function hasLangContent(block) {
    if (!block) return false;
    return Boolean(block.fullName || block.street1 || block.city || block.district);
  }

  function hasAnyGeo(block) {
    if (!block) return false;
    return Boolean(hasLangContent(block) || block.province || block.country);
  }

  function formatProfileSummary(profile, preferLang = "zh") {
    const p = normalizeProfile(profile);
    const hasZh = hasLangContent(p.zh);
    const hasEn = hasLangContent(p.en);
    const useEn = preferLang === "en"
      ? (hasEn || (!hasZh && hasAnyGeo(p.en)))
      : (!hasZh && hasEn);
    const block = useEn ? p.en : p.zh;
    const parts = [];
    if (block.fullName) parts.push(block.fullName);
    if (p.phone) parts.push(p.phone);
    const addr = useEn
      ? [block.street1, block.city, block.province && block.province !== block.city ? block.province : "", p.postalCode].filter(Boolean).join(", ")
      : [block.province, block.city && block.city !== block.province ? block.city : "", block.district, block.street1].filter(Boolean).join("");
    if (addr) parts.push(addr);
    return parts.join(" · ") || "尚未填写地址详情";
  }

  /* ===== 整段中英文地址智能粘贴解析 ===== */
  function parseAddressText(rawText) {
    const text = String(rawText || "")
      .replace(/\r\n?/g, "\n")
      .replace(/：/g, ":")
      .replace(/，/g, ",")
      .replace(/；/g, ";")
      .replace(/\u3000/g, " ")
      .trim();

    if (!text) {
      return { ok: false, error: "请先粘贴一段中文或英文地址文本。" };
    }

    const cjkCount = (text.match(/[\u4e00-\u9fff]/g) || []).length;
    const latinCount = (text.match(/[a-zA-Z]/g) || []).length;
    const detectedLang = cjkCount >= 3 && cjkCount * 2 >= latinCount ? "zh" : "en";

    const result = {
      phone: "",
      phoneCountryCode: "",
      email: "",
      postalCode: "",
      zh: {},
      en: {}
    };

    let working = text;

    // 1. 提取电子邮箱
    const emailMatch = working.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    if (emailMatch) {
      result.email = emailMatch[0];
      working = working.replace(new RegExp(`(?:电子邮箱|邮箱|e-?mail)\\s*[:：]?\\s*${escapeRegex(emailMatch[0])}`, "i"), " ");
      working = working.replace(emailMatch[0], " ");
    }

    if (detectedLang === "zh") {
      parseChineseAddress(working, result);
    } else {
      parseEnglishAddress(working, result);
    }

    // 双向自动映射国家与省州，减少用户重复录入
    if (detectedLang === "zh") {
      if (!result.zh.country && (result.zh.province || result.zh.city)) {
        result.zh.country = "中国";
      }
      if (result.zh.country && !result.en.country) {
        const t = translateCountry(result.zh.country, "en");
        if (t) result.en.country = t;
      }
      if (result.zh.province && !result.en.province) {
        const c = findCountry(result.zh.country);
        const t = translateRegion(result.zh.province, "en", c?.code || "CN");
        if (t) result.en.province = t;
      }
      if (result.zh.fullName && !result.zh.lastName) {
        const sp = splitChineseName(result.zh.fullName);
        result.zh.lastName = sp.lastName;
        result.zh.firstName = sp.firstName;
      }
      if (!result.phoneCountryCode) {
        const c = findCountry(result.zh.country);
        result.phoneCountryCode = c?.dial || "+86";
      }
    } else {
      if (result.en.country && !result.zh.country) {
        const t = translateCountry(result.en.country, "zh");
        if (t) result.zh.country = t;
      }
      if (result.en.province && !result.zh.province) {
        const c = findCountry(result.en.country);
        const t = translateRegion(result.en.province, "zh", c?.code);
        if (t) result.zh.province = t;
      }
      if (result.en.fullName && !result.en.firstName) {
        const sp = splitEnglishName(result.en.fullName);
        result.en.firstName = sp.firstName;
        result.en.lastName = sp.lastName;
      }
      if (!result.phoneCountryCode) {
        const c = findCountry(result.en.country);
        result.phoneCountryCode = c?.dial || "+1";
      }
    }

    const summaryFields = collectFilledLabels(result, detectedLang);
    if (!summaryFields.length) {
      return { ok: false, error: "未能从文本中识别出有效地址字段，请检查格式后重试。" };
    }

    return {
      ok: true,
      detectedLang,
      patch: result,
      summaryFields
    };
  }

  function escapeRegex(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function parseChineseAddress(raw, out) {
    let text = raw;

    // 提取带标签项（如 "收货人: 张三"、"手机: 138..."、"邮编: 100022"、"公司: xxx"）
    const labeledName = text.match(/(?:收货人|收件人|联系人|姓名)\s*:\s*([^\n,;，；\d]{2,16})/);
    if (labeledName) {
      out.zh.fullName = cleanStr(labeledName[1]);
      text = text.replace(labeledName[0], "\n");
    }

    const labeledCompany = text.match(/(?:公司名称|公司|单位)\s*:\s*([^\n,;，；]{2,40})/);
    if (labeledCompany) {
      out.zh.company = cleanStr(labeledCompany[1]);
      text = text.replace(labeledCompany[0], "\n");
    }

    const labeledZip = text.match(/(?:邮政编码|邮编)\s*:\s*(\d{5,6})/);
    if (labeledZip) {
      out.postalCode = labeledZip[1];
      text = text.replace(labeledZip[0], "\n");
    }

    // 提取手机号或固话（支持 +86 前缀与连字符）
    const phoneMatch = text.match(/(?:(?:手机号|联系电话|手机|电话|联系方式)\s*:\s*)?(?:(\+\d{1,3})[\s-]*)?(1[3-9]\d[\s-]?\d{4}[\s-]?\d{4}|0\d{2,3}-\d{7,8})/);
    if (phoneMatch) {
      if (phoneMatch[1]) out.phoneCountryCode = phoneMatch[1];
      out.phone = phoneMatch[2].replace(/[\s-]/g, "");
      text = text.replace(phoneMatch[0], "\n");
    }

    // 剥离“所在地区:”“详细地址:”“收货地址:”“地址:”前缀
    text = text.replace(/(?:所在地区|省市区|详细地址|收货地址|收件地址|联系地址|地址)\s*:\s*/g, " ");

    // 提取游离的 6 位中国邮编（避免误伤门牌号）
    if (!out.postalCode) {
      const zipMatch = text.match(/(?:^|[\s,;(\[])([1-9]\d{5})(?=$|[\s,;)\]])/);
      if (zipMatch) {
        out.postalCode = zipMatch[1];
        text = text.replace(zipMatch[0], " ");
      }
    }

    // 尝试匹配国家
    for (const c of COUNTRIES) {
      const names = [c.zh, ...c.zhAliases].filter(n => n.length >= 2);
      const found = names.find(n => text.includes(n));
      if (found) {
        out.zh.country = c.zh;
        text = text.replace(found, " ");
        break;
      }
    }

    // 匹配中国省/直辖市/自治区（按长度降序，先全称后简称）
    const provCandidates = [];
    for (const p of CN_PROVINCES) {
      provCandidates.push({ token: p.zh, p });
      if (p.shortZh !== p.zh) provCandidates.push({ token: p.shortZh, p });
    }
    provCandidates.sort((a, b) => b.token.length - a.token.length);

    let matchedProv = null;
    let provIdx = -1;
    let provTokenLen = 0;
    for (const cand of provCandidates) {
      const idx = text.indexOf(cand.token);
      if (idx >= 0) {
        matchedProv = cand.p;
        provIdx = idx;
        provTokenLen = cand.token.length;
        break;
      }
    }

    let addrPart = "";
    let beforeProv = "";
    if (matchedProv) {
      out.zh.province = matchedProv.zh;
      beforeProv = cleanStr(text.slice(0, provIdx));
      addrPart = text.slice(provIdx + provTokenLen).replace(/^[\s,;/]+/, "");
      // 直辖市如果后面重复写了一次“北京市”或“北京”，先去掉重复前缀
      if (matchedProv.isMunicipality) {
        out.zh.city = matchedProv.zh;
        addrPart = addrPart.replace(new RegExp(`^(${escapeRegex(matchedProv.zh)}|${escapeRegex(matchedProv.shortZh)}市?)\\s*`), "");
      } else {
        // 匹配地级市 / 自治州 / 地区 / 盟
        const cityMatch = addrPart.match(/^([\u4e00-\u9fff]{2,7}?(?:自治州|地区|市|盟))(?:\s*)/);
        if (cityMatch) {
          out.zh.city = cityMatch[1];
          addrPart = addrPart.slice(cityMatch[0].length);
        } else {
          // 兼容省略“市”字的常见主要城市
          const shortCityMatch = addrPart.match(/^(深圳|广州|杭州|南京|苏州|武汉|成都|西安|郑州|长沙|青岛|宁波|厦门|大连|沈阳|哈尔滨|长春|济南|福州|合肥|南昌|昆明|贵阳|南宁|海口|兰州|银川|西宁|乌鲁木齐|拉萨|呼和浩特|石家庄|太原|无锡|佛山|东莞|珠海|温州|绍兴|嘉兴|泉州|烟台|南通|常州|徐州|洛阳)/);
          if (shortCityMatch) {
            out.zh.city = shortCityMatch[1] + "市";
            addrPart = addrPart.slice(shortCityMatch[0].length).replace(/^\s+/, "");
          }
        }
      }

      // 匹配区 / 县 / 旗 / 县级市
      const distMatch = addrPart.match(/^([\u4e00-\u9fff]{2,8}?(?:新区|开发区|高新区|示范区|自治县|自治旗|区|县|旗|市))(?:\s*)/);
      if (distMatch) {
        out.zh.district = distMatch[1];
        addrPart = addrPart.slice(distMatch[0].length);
      }

      addrPart = cleanStr(addrPart.replace(/^[,;\s]+/, ""));
    } else {
      addrPart = cleanStr(text);
    }

    // 如果尚未提取姓名，尝试从省份前的短文本或末尾换行后的短文本提取
    const CN_NAME_STOP = /^(?:收货人|收件人|联系人|寄件人|发件人|姓名|名字|手机|手机号|电话|邮编|邮政编码|地址|详细地址|收货地址|所在地区|省市区|公司|单位|备注)$/;
    const isLikelyCnName = s => /^[\u4e00-\u9fff]{2,4}$/.test(s) && !CN_NAME_STOP.test(s) && !/[省市区县路街号楼室单元镇乡村园区]/.test(s);
    if (!out.zh.fullName && beforeProv) {
      const tokens = beforeProv.split(/[\n,;，；\s]+/).map(cleanStr).filter(Boolean);
      const nameTok = tokens.find(isLikelyCnName);
      if (nameTok) {
        out.zh.fullName = nameTok;
      }
    }
    if (!out.zh.fullName && addrPart) {
      const parts = addrPart.split(/[\n,]+/).map(cleanStr).filter(Boolean);
      if (parts.length >= 2) {
        const last = parts[parts.length - 1];
        const first = parts[0];
        if (isLikelyCnName(last)) {
          out.zh.fullName = last;
          addrPart = parts.slice(0, -1).join(" ");
        } else if (!matchedProv && isLikelyCnName(first)) {
          out.zh.fullName = first;
          addrPart = parts.slice(1).join(" ");
        }
      } else {
        const tailSpace = addrPart.match(/^(.+?)\s+([\u4e00-\u9fff]{2,4})$/);
        if (tailSpace && isLikelyCnName(tailSpace[2])) {
          out.zh.fullName = tailSpace[2];
          addrPart = cleanStr(tailSpace[1]);
        }
      }
    }

    // 拆分详细街道与楼栋/室门牌（可选）
    if (addrPart) {
      addrPart = addrPart.replace(/\n+/g, " ").replace(/\s*,\s*/g, " ").trim();
      const splitUnit = addrPart.match(/^(.+(?:路|街|道|巷|弄|村|园|广场|大厦|中心|小区|家园|公寓|院|胡同)(?:\d+号)?院?)\s*((?:\d+|[A-Za-z]{1,2})(?:号楼|栋|幢|座|单元|层|楼|室|房).*)$/);
      if (splitUnit && splitUnit[1].length >= 4) {
        out.zh.street1 = cleanStr(splitUnit[1]);
        out.zh.street2 = cleanStr(splitUnit[2]);
      } else {
        out.zh.street1 = addrPart;
      }
    }
  }

  function parseEnglishAddress(raw, out) {
    let text = raw;

    // 1. 提取国际/北美电话
    const phoneMatch = text.match(/(?:(?:phone|tel|mobile|contact)\s*:\s*)?(\+\d{1,3}[\s.-]?)?(?:\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}|\+\d{1,3}[\s.-]?\d{7,12})/i);
    if (phoneMatch) {
      const fullNum = cleanStr(phoneMatch[0].replace(/^(?:phone|tel|mobile|contact)\s*:\s*/i, ""));
      const dialMatch = fullNum.match(/^(\+\d{1,3})[\s.-]*(.+)$/);
      if (dialMatch) {
        out.phoneCountryCode = dialMatch[1];
        out.phone = cleanStr(dialMatch[2]);
      } else {
        out.phone = fullNum;
      }
      text = text.replace(phoneMatch[0], "\n");
    }

    // 2. 检查是否是明确的 key: value 格式
    const kvLines = text.split("\n").map(cleanStr).filter(Boolean);
    const kvMap = {};
    let kvHits = 0;
    for (const line of kvLines) {
      const m = line.match(/^([a-zA-Z0-9\s/_-]+?)\s*:\s*(.+)$/);
      if (m) {
        kvMap[m[1].toLowerCase().trim()] = cleanStr(m[2]);
        kvHits++;
      }
    }
    if (kvHits >= 2) {
      for (const [k, v] of Object.entries(kvMap)) {
        if (/^(full\s*name|name|recipient|contact)$/.test(k)) out.en.fullName = v;
        else if (/^(first\s*name|given\s*name)$/.test(k)) out.en.firstName = v;
        else if (/^(last\s*name|family\s*name|surname)$/.test(k)) out.en.lastName = v;
        else if (/^(company|org|organization)$/.test(k)) out.en.company = v;
        else if (/^(country|region)$/.test(k)) out.en.country = v;
        else if (/^(state|province|state\/province|prefecture)$/.test(k)) out.en.province = v;
        else if (/^(city|town|locality)$/.test(k)) out.en.city = v;
        else if (/^(district|county|suburb)$/.test(k)) out.en.district = v;
        else if (/^(address(\s*line)?\s*1|street(\s*address)?|address)$/.test(k)) out.en.street1 = v;
        else if (/^(address(\s*line)?\s*2|apt|suite|unit|apartment)$/.test(k)) out.en.street2 = v;
        else if (/^(zip|zip\s*code|postal\s*code|postcode)$/.test(k)) out.postalCode = v;
        else if (/^(phone|mobile|tel|telephone)$/.test(k) && !out.phone) out.phone = v;
      }
      if (!out.en.fullName && (out.en.firstName || out.en.lastName)) {
        out.en.fullName = [out.en.firstName, out.en.lastName].filter(Boolean).join(" ");
      }
      return;
    }

    // 3. 自由多行或逗号分隔格式解析
    let parts = text.includes("\n")
      ? text.split("\n").map(cleanStr).filter(Boolean)
      : text.split(",").map(cleanStr).filter(Boolean);

    // 拆出最后一项里的国家
    if (parts.length > 0) {
      const last = parts[parts.length - 1];
      const matchedCountry = findCountry(last);
      if (matchedCountry) {
        out.en.country = matchedCountry.en;
        parts.pop();
      } else {
        // 可能是 "CA 94105 USA" 在同一段里
        for (const c of COUNTRIES) {
          const allNames = [c.en, ...c.enAliases, c.code, c.alpha3].sort((a, b) => b.length - a.length);
          const hit = allNames.find(n => new RegExp(`(?:^|[,\\s])${escapeRegex(n)}$`, "i").test(last));
          if (hit && last.length > hit.length + 1) {
            out.en.country = c.en;
            parts[parts.length - 1] = cleanStr(last.slice(0, last.length - hit.length).replace(/[,\s]+$/, ""));
            break;
          }
        }
      }
    }

    // 重新扁平按逗号拆开细粒度分析（保留原行结构线索）
    const tokens = [];
    for (const p of parts) {
      const sub = p.split(",").map(cleanStr).filter(Boolean);
      for (const s of sub) tokens.push(s);
    }

    // 识别邮编 + 州/省 + 城市（从后往前扫）
    for (let i = tokens.length - 1; i >= 0; i--) {
      const tok = tokens[i];
      // 美式 "CA 94105" 或 "California 94105-1234"
      const usStateZip = tok.match(/^([A-Za-z\s]{2,24}?)\s+(\d{5}(?:-\d{4})?)$/);
      if (usStateZip && findUsState(usStateZip[1])) {
        const st = findUsState(usStateZip[1]);
        out.en.province = st.en;
        out.postalCode = usStateZip[2];
        if (!out.en.country) out.en.country = "United States";
        tokens.splice(i, 1);
        if (i - 1 >= 0 && !out.en.city && !/\d/.test(tokens[i - 1])) {
          out.en.city = tokens[i - 1];
          tokens.splice(i - 1, 1);
          i--;
        }
        continue;
      }

      // 通用 "Beijing 100022" 或 "London SW1A 1AA" 或 "Toronto ON M5V 2T6"
      const cnProvZip = tok.match(/^([A-Za-z\s]{2,24}?)\s+(\d{6})$/);
      if (cnProvZip && findCnProvince(cnProvZip[1])) {
        const pr = findCnProvince(cnProvZip[1]);
        out.en.province = pr.en;
        if (pr.isMunicipality && !out.en.city) out.en.city = pr.en;
        out.postalCode = cnProvZip[2];
        if (!out.en.country) out.en.country = "China";
        tokens.splice(i, 1);
        continue;
      }

      // 日式 "Tokyo 100-0004"
      const jpPrefZip = tok.match(/^([A-Za-z\s-]{3,28}?)\s+(\d{3}-\d{4})$/);
      if (jpPrefZip && findJpPrefecture(jpPrefZip[1])) {
        const pref = findJpPrefecture(jpPrefZip[1]);
        out.en.province = pref.en;
        out.postalCode = jpPrefZip[2];
        if (!out.en.country) out.en.country = "Japan";
        tokens.splice(i, 1);
        continue;
      }

      // 台湾 "Taipei 110" / "Taipei City 11049"
      const twRegZip = tok.match(/^([A-Za-z\s]{4,24}?)\s+(\d{3}(?:\d{2})?)$/);
      if (twRegZip && findTwRegion(twRegZip[1])) {
        const reg = findTwRegion(twRegZip[1]);
        out.en.province = reg.en;
        if (reg.isMunicipality && !out.en.city) out.en.city = reg.en;
        out.postalCode = twRegZip[2];
        if (!out.en.country) out.en.country = "Taiwan";
        tokens.splice(i, 1);
        continue;
      }

      // 纯邮编段（美/英/加/中/日）
      if (!out.postalCode && /^(?:\d{5}(?:-\d{4})?|\d{6}|\d{3}-\d{4}|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}|[A-Z]\d[A-Z]\s?\d[A-Z]\d)$/i.test(tok)) {
        out.postalCode = tok.toUpperCase();
        tokens.splice(i, 1);
        continue;
      }

      // 独立州/省/都道府县/台湾县市段
      if (!out.en.province) {
        const st = findUsState(tok);
        if (st && (tok.length > 2 || i >= tokens.length - 2)) {
          out.en.province = st.en;
          if (!out.en.country) out.en.country = "United States";
          tokens.splice(i, 1);
          if (i - 1 >= 0 && !out.en.city && !/\d/.test(tokens[i - 1])) {
            out.en.city = tokens[i - 1];
            tokens.splice(i - 1, 1);
            i--;
          }
          continue;
        }
        const jp = findJpPrefecture(tok);
        if (jp && tok.length > 2) {
          out.en.province = jp.en;
          if (!out.en.country) out.en.country = "Japan";
          tokens.splice(i, 1);
          continue;
        }
        const tw = findTwRegion(tok);
        if (tw && tok.length > 3) {
          out.en.province = tw.en;
          if (tw.isMunicipality && !out.en.city) out.en.city = tw.en;
          if (!out.en.country) out.en.country = "Taiwan";
          tokens.splice(i, 1);
          continue;
        }
        const pr = findCnProvince(tok);
        if (pr && tok.length > 2) {
          out.en.province = pr.en;
          if (pr.isMunicipality && !out.en.city) out.en.city = pr.en;
          if (!out.en.country) out.en.country = "China";
          tokens.splice(i, 1);
          continue;
        }
      }

      // 独立区名如 "Chaoyang District"
      if (!out.en.district && /\b(district|county|borough|ward)\b/i.test(tok) && !/\d/.test(tok)) {
        out.en.district = tok;
        tokens.splice(i, 1);
        continue;
      }
    }

    // 若还未找到城市，但尾部仍有不含数字且非街道后缀的段，设为 city
    const streetWordRe = /\b(st|street|rd|road|ave|avenue|blvd|boulevard|dr|drive|ln|lane|way|ct|court|pl|place|pkwy|hwy|highway|apt|suite|ste|unit|room|rm|floor|fl|bldg|building|no\.?|#)\b/i;
    if (!out.en.city && tokens.length >= 2) {
      const tail = tokens[tokens.length - 1];
      if (!/\d/.test(tail) && !streetWordRe.test(tail)) {
        out.en.city = tail;
        tokens.pop();
      }
    }

    // 首位如果不含数字且不含街道词、单词数 1~4，识别为姓名
    if (tokens.length >= 2) {
      const first = tokens[0];
      const words = first.split(/\s+/).filter(Boolean);
      if (!/\d/.test(first) && !streetWordRe.test(first) && words.length >= 1 && words.length <= 4 && !/^(inc|llc|ltd|corp|co\.?)$/i.test(words[words.length - 1])) {
        out.en.fullName = first;
        tokens.shift();
      }
    }

    // 提取独立的 Apt / Suite / Unit / Room 作为 street2
    const unitOnlyRe = /^(?:apt|apartment|suite|ste|unit|room|rm|floor|fl|bldg|building|#|flat)\b/i;
    const streetPieces = [];
    for (const tok of tokens) {
      if (!out.en.street2 && unitOnlyRe.test(tok) && tokens.length > 1) {
        out.en.street2 = tok;
      } else {
        streetPieces.push(tok);
      }
    }

    if (streetPieces.length) {
      let mainStreet = streetPieces.join(", ");
      // 拆分行内尾部的 "Apt 4B" / "Suite 200" / "Unit 5"
      if (!out.en.street2) {
        const inlineUnit = mainStreet.match(/^(.+?)\s+((?:apt|apartment|suite|ste|unit|room|rm|flat|#)\.?\s*[a-z0-9-]+)$/i);
        if (inlineUnit) {
          mainStreet = cleanStr(inlineUnit[1].replace(/,$/, ""));
          out.en.street2 = cleanStr(inlineUnit[2]);
        }
      }
      out.en.street1 = mainStreet;
    }
  }

  function collectFilledLabels(patch, lang) {
    const labels = [];
    const block = patch[lang] || {};
    if (block.fullName) labels.push("姓名");
    if (patch.phone) labels.push("电话");
    if (patch.email) labels.push("邮箱");
    if (block.country) labels.push("国家");
    if (block.province) labels.push("省/州");
    if (block.city) labels.push("城市");
    if (block.district) labels.push("区/县");
    if (block.street1) labels.push("街道地址");
    if (block.street2) labels.push("门牌/公寓");
    if (patch.postalCode) labels.push("邮编");
    if (block.company) labels.push("公司");
    return labels;
  }

  /* ===== 网页表单字段中英文分类引擎 ===== */
  const IGNORED_INPUT_TYPES = new Set([
    "hidden", "password", "checkbox", "radio", "file", "submit", "button",
    "reset", "image", "range", "color", "date", "datetime-local", "month",
    "week", "time", "search"
  ]);

  const EXCLUDE_STRONG_RE = /(?:password|passwd|passcode|captcha|vcode|verify[_ -]?code|verification[_ -]?code|sms[_ -]?code|otp|one[_ -]?time|card[_ -]?number|cc[_ -]?number|cc[_ -]?exp|cc[_ -]?csc|cc[_ -]?name|cardholder|name\s+on\s+card|cvv|cvc|security[_ -]?code|expir(?:y|ation)|routing[_ -]?number|iban|swift|bic|coupon|promo[_ -]?code|voucher|gift[_ -]?card|discount[_ -]?code|search|keyword|ip[_ -]?address|mac[_ -]?address|wallet[_ -]?address|contract[_ -]?address|bitcoin|ethereum|website|homepage|web\s*url|address[_ -]?(?:label|nickname|alias|title)|furigana|katakana|密码|密碼|验证码|驗證碼|校验码|动态码|银行卡|信用卡|卡号|卡號|持卡人|安全码|有效期|优惠券|优惠码|優惠碼|折扣码|折扣碼|搜索|搜尋|关键词|网址|钱包地址|合约地址|买家留言|订单备注|備註|留言|地址标签|地址别名|パスワード|認証コード|クーポン|検索|フリガナ|ふりがな|カタカナ)/i;

  const EXCLUDE_LOGIN_NAME_RE = /(?:^|\s)(?:username|user\s*name|login\s*name|account\s*name|nick\s*name|screen\s*name|handle|用户名|登录名|账号|帐号|昵称)(?:\s|$)/i;

  const AUTOCOMPLETE_MAP = {
    "name": "fullName",
    "given-name": "firstName",
    "additional-name": "firstName",
    "family-name": "lastName",
    "organization": "company",
    "street-address": "street1",
    "address-line1": "street1",
    "address-line2": "street2",
    "address-line3": "street2",
    "address-level1": "province",
    "address-level2": "city",
    "address-level3": "district",
    "address-level4": "district",
    "country": "country",
    "country-name": "country",
    "postal-code": "postalCode",
    "tel": "phone",
    "tel-national": "phone",
    "tel-local": "phone",
    "tel-country-code": "phoneCountryCode",
    "email": "email"
  };

  function tokenizeAttr(str) {
    return cleanStr(str)
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
      .replace(/[_\-./:\[\]()]+/g, " ")
      .replace(/\s+/g, " ")
      .toLowerCase()
      .trim();
  }

  function probeSelectOptions(samples) {
    if (!Array.isArray(samples) || samples.length < 3) return null;
    let countryHits = 0;
    let cnProvHits = 0;
    let usStateHits = 0;
    let jpPrefHits = 0;
    let twRegHits = 0;
    let dialHits = 0;

    for (const item of samples.slice(0, 60)) {
      const text = cleanStr(typeof item === "string" ? item : item?.text);
      const val = cleanStr(typeof item === "string" ? item : item?.value);
      if (!text && !val) continue;
      if (/^(?:请选择|請選擇|选择|選擇|選択|select|choose|--)/i.test(text)) continue;

      if (/\+\d{1,3}\b/.test(text) || /^\+\d{1,3}$/.test(val)) {
        dialHits++;
      }
      if (findCountry(text) || (val.length === 2 && findCountry(val))) {
        countryHits++;
      }
      if (findCnProvince(text)) {
        cnProvHits++;
      }
      if (findUsState(text) || (val.length === 2 && findUsState(val))) {
        usStateHits++;
      }
      if (findJpPrefecture(text) || (val.startsWith("JP-") && findJpPrefecture(val))) {
        jpPrefHits++;
      }
      if (findTwRegion(text) || (val.startsWith("TW-") && findTwRegion(val))) {
        twRegHits++;
      }
    }

    if (dialHits >= 3) return { type: "phoneCountryCode", score: 92 };
    const maxRegionHits = Math.max(cnProvHits, usStateHits, jpPrefHits, twRegHits);
    if (countryHits >= 4 && countryHits >= maxRegionHits) {
      return { type: "country", score: 95 };
    }
    if (maxRegionHits >= 4) {
      return { type: "province", score: 90 };
    }
    return null;
  }

  // 每个语义字段的加权正则规则：[正则, 权重]
  const FIELD_RULES = {
    postalCode: [
      [/(?:邮政编码|郵政編碼|邮编|郵編|邮递区号|郵遞區號|郵便番号|〒)/, 44],
      [/\b(?:postal\s*code|post\s*code|postcode|zip\s*code|zipcode|eircode|pin\s*code)\b/i, 44],
      [/\b(?:zip|postal|plz|cep)\b/i, 34]
    ],
    email: [
      [/(?:电子邮箱|電子郵箱|電子郵件|電子信箱|邮箱地址|邮箱|郵箱|电邮|電郵|メールアドレス|メール)/, 44],
      [/\b(?:e\s*mail\s*address|email\s*address|e\s*mail|email)\b/i, 44]
    ],
    phoneCountryCode: [
      [/(?:国际区号|國際區號|国家区号|國家區號|手机区号|电话区号|区号|區號|国番号)/, 42],
      [/\b(?:country\s*(?:dial(?:ing)?|phone|calling)?\s*code|dial\s*code|calling\s*code|phone\s*prefix|tel\s*country\s*code|idd)\b/i, 44]
    ],
    phone: [
      [/(?:手机号码|手機號碼|联系电话|聯絡電話|聯繫電話|收货电话|收件人电话|收件人電話|移动电话|手机号|手機號|电话号码|電話號碼|電話番号|携帯電話|連絡先|手机|手機|电话|電話|联系方式)/, 40],
      [/\b(?:phone\s*number|mobile\s*number|cell\s*phone|telephone|phone|mobile|tel\b|contact\s*number)\b/i, 38]
    ],
    country: [
      [/(?:国家\s*[/／、与和]?\s*地区|國家\s*[/／、與和]?\s*地區|国\s*[/／・]?\s*地域|所在国家|所在國家|收货国家|国家名称|國家名稱|国籍|國籍|国家|國家|国名)/, 40],
      [/\b(?:country\s*(?:\/|\s*or\s*|\s*&\s*)?\s*region|country\s*name|shipping\s*country|billing\s*country|country)\b/i, 38]
    ],
    province: [
      [/(?:都道府県|都道府縣|縣\s*[/／]?\s*市|縣市)/, 42],
      [/(?:省\s*[/／、]?\s*自治区\s*[/／、]?\s*直辖市|省\s*[/／]?\s*州|省份|所在省|直辖市|自治区|省|州)/, 36],
      [/\b(?:state\s*(?:\/|\s*or\s*)?\s*province|province\s*(?:\/|\s*or\s*)?\s*state|state\s*(?:\/|\s*or\s*)?\s*region|province|prefecture|administrative\s*area|state|county\/state)\b/i, 38]
    ],
    city: [
      [/(?:市区町村|市區町村)/, 42],
      [/(?:所在城市|城市名称|城市|地级市|市)/, 32],
      [/\b(?:city\s*(?:\/|\s*or\s*)?\s*town|city|town|locality|municipality)\b/i, 36]
    ],
    district: [
      [/(?:鄉\s*[/／]?\s*鎮\s*[/／]?\s*市\s*[/／]?\s*區|鄉鎮市區|乡镇市区)/, 42],
      [/(?:所在区县|区\s*[/／]?\s*县|區\s*[/／]?\s*縣|行政区|行政區|区县|區縣|县区|城区|街道办事处|区|區|县|縣|鄉|鎮)/, 32],
      [/\b(?:district|county|suburb|borough|township|ward|neighborhood|neighbourhood)\b/i, 34]
    ],
    regionCombined: [
      [/(?:所在地区|所在地區|省\s*[/／、]?\s*市\s*[/／、]?\s*区|省市区|地区选择|收货地区)/, 44],
      [/\b(?:region\s*\/\s*area|province\s*city\s*district)\b/i, 42]
    ],
    street2: [
      [/(?:门牌号|門牌號碼|門牌號|楼栋|樓棟|楼层|樓層|单元|單元|房间号|房間號|室号|补充地址|地址\s*2|地址行\s*2|第二行地址|建物名|部屋番号|マンション|アパート|ビル名)/, 44],
      [/\b(?:address\s*(?:line)?\s*2|addr\s*2|street\s*2|apt|apartment|suite|ste|unit|building|bldg|floor|room|flat)\b/i, 44]
    ],
    street1: [
      [/(?:详细地址|詳細地址|街道地址|街道门牌|收货地址|收貨地址|收件地址|邮寄地址|郵寄地址|寄送地址|联系地址|聯絡地址|家庭住址|居住地址|通信地址|地址行\s*1|地址\s*1|街道|住址|地址|住所|番地|丁目)/, 36],
      [/\b(?:street\s*address|address\s*(?:line)?\s*1|addr\s*1|shipping\s*address|billing\s*address|delivery\s*address|mailing\s*address|home\s*address|street\s*name|street|address)\b/i, 34]
    ],
    firstName: [
      [/(?:^|\s)(?:名|名字|名（英文）|英文名)(?:\s|$)/, 34],
      [/\b(?:first\s*name|given\s*name|forename|fname|first)\b/i, 42]
    ],
    lastName: [
      [/(?:^|\s)(?:姓|姓氏|姓（英文）)(?:\s|$)/, 36],
      [/\b(?:last\s*name|family\s*name|surname|lname|last)\b/i, 42]
    ],
    fullName: [
      [/(?:收货人姓名|收貨人姓名|收件人姓名|联系人姓名|聯絡人姓名|真实姓名|收货人|收貨人|收件人|联系人|聯絡人|姓名|全名|お名前|氏名|宛名)/, 42],
      [/\b(?:full\s*name|recipient(?:\s*name)?|consignee|contact\s*name|your\s*name|shipping\s*name|billing\s*name|receiver(?:\s*name)?|customer\s*name)\b/i, 42],
      [/\bname\b/i, 16]
    ],
    company: [
      [/(?:公司名称|公司名稱|单位名称|單位名稱|公司|单位|機構名稱|机构名称|企业名称|会社名|法人名)/, 36],
      [/\b(?:company(?:\s*name)?|organization|organisation|business\s*name|employer|firm)\b/i, 38]
    ]
  };

  function classifyFieldDescriptor(desc) {
    if (!desc || typeof desc !== "object") return null;
    const tag = String(desc.tagName || "input").toLowerCase();
    const type = String(desc.type || (tag === "input" ? "text" : tag)).toLowerCase();
    if (tag === "input" && IGNORED_INPUT_TYPES.has(type)) return null;
    if (tag !== "input" && tag !== "textarea" && tag !== "select") return null;

    const acRaw = cleanStr(desc.autocomplete).toLowerCase();
    const label = cleanStr(desc.label);
    const ariaLabel = cleanStr(desc.ariaLabel);
    const placeholder = cleanStr(desc.placeholder);
    const nearbyText = cleanStr(desc.nearbyText);
    const attrText = tokenizeAttr([desc.name, desc.id, desc.dataAttrs].filter(Boolean).join(" "));
    const classText = tokenizeAttr(desc.className);
    const primaryHuman = [label, ariaLabel, placeholder].filter(Boolean).join(" ");
    const allText = [acRaw, primaryHuman, attrText].filter(Boolean).join(" ");

    // 严格排除敏感/非地址字段
    if (EXCLUDE_STRONG_RE.test(primaryHuman) || EXCLUDE_STRONG_RE.test(attrText) || EXCLUDE_STRONG_RE.test(acRaw)) {
      return null;
    }
    if (EXCLUDE_LOGIN_NAME_RE.test(primaryHuman) || EXCLUDE_LOGIN_NAME_RE.test(attrText)) {
      return null;
    }

    const scores = {};
    const addScore = (fieldType, pts) => {
      scores[fieldType] = (scores[fieldType] || 0) + pts;
    };

    let explicitAutocomplete = false;
    let acMatchedType = null;
    if (acRaw && acRaw !== "off" && acRaw !== "on" && acRaw !== "new-password" && acRaw !== "username") {
      const tokens = acRaw.split(/\s+/);
      for (const tok of tokens) {
        if (AUTOCOMPLETE_MAP[tok]) {
          acMatchedType = AUTOCOMPLETE_MAP[tok];
          explicitAutocomplete = true;
          addScore(acMatchedType, 110);
          break;
        }
      }
    }

    // <select> 选项内容探测
    if (tag === "select" && Array.isArray(desc.selectSample) && desc.selectSample.length) {
      const probed = probeSelectOptions(desc.selectSample);
      if (probed) addScore(probed.type, probed.score);
    }

    // 原生 type 提示
    if (type === "email") addScore("email", 85);
    if (type === "tel") addScore("phone", 48);

    // 多维度权重文本打分
    const sources = [
      { text: label, weight: 2.6 },
      { text: ariaLabel, weight: 2.3 },
      { text: placeholder, weight: 2.0 },
      { text: attrText, weight: 1.9 },
      { text: nearbyText, weight: 1.1 },
      { text: classText, weight: 0.45 }
    ];

    for (const src of sources) {
      if (!src.text) continue;
      for (const [fieldType, rules] of Object.entries(FIELD_RULES)) {
        let bestForSrc = 0;
        for (const [re, baseWeight] of rules) {
          if (re.test(src.text)) {
            if (baseWeight > bestForSrc) bestForSrc = baseWeight;
          }
        }
        if (bestForSrc > 0) {
          addScore(fieldType, bestForSrc * src.weight);
        }
      }
    }

    // 关键消歧规则
    // 1) "email address" 不应匹配为 street1
    if (scores.email && /(?:e-?mail\s*address|邮箱地址)/i.test(allText)) {
      scores.street1 = Math.max(0, (scores.street1 || 0) - 90);
    }
    // 2) "country code" / "区号" 不应匹配为 country
    if (scores.phoneCountryCode && /(?:country\s*(?:dial|phone|calling)?\s*code|dial\s*code|区号)/i.test(allText)) {
      scores.country = Math.max(0, (scores.country || 0) - 100);
      scores.phone = Math.max(0, (scores.phone || 0) - 45);
    }
    // 3) "street name" / "city name" / "company name" / "country name" 不应匹配为 fullName
    if (/(?:street|city|company|country|state|province|district)\s*name/i.test(allText) || /(?:城市|公司|单位|国家)名称/.test(allText)) {
      scores.fullName = Math.max(0, (scores.fullName || 0) - 65);
    }
    // 4) "address 2" / "apt" / "门牌号" / "建物名" 优先于 street1
    if (scores.street2 && scores.street1 && /(?:line\s*2|address\s*2|addr\s*2|apt|suite|unit|门牌号|門牌|楼栋|樓棟|樓層|单元|补充地址|建物名|部屋番号|マンション)/i.test(allText)) {
      scores.street2 += 35;
    }
    // 5) "所在地区" / "省市区" 优先于单个 province/city/district；台湾“縣市”/日文“都道府県”优先为 province；台湾“鄉鎮市區”优先为 district；日文“市区町村”优先为 city
    if (scores.regionCombined) {
      scores.regionCombined += 30;
    }
    if (scores.province && /(?:都道府県|都道府縣|縣\s*[/／]?\s*市|縣市)/.test(primaryHuman)) {
      scores.province += 60;
      scores.city = Math.max(0, (scores.city || 0) - 50);
    }
    if (scores.district && /(?:鄉\s*[/／]?\s*鎮\s*[/／]?\s*市\s*[/／]?\s*區|鄉鎮市區|乡镇市区)/.test(primaryHuman)) {
      scores.district += 60;
      scores.city = Math.max(0, (scores.city || 0) - 50);
    }
    if (scores.city && /(?:市区町村|市區町村)/.test(primaryHuman)) {
      scores.city += 45;
      scores.district = Math.max(0, (scores.district || 0) - 40);
    }
    // 6) "Full name (First and Last name)" 同时出现 first 和 last 时归为 fullName
    if (/\bfirst\b/i.test(allText) && /\blast\b/i.test(allText)) {
      scores.fullName = (scores.fullName || 0) + 60;
      scores.firstName = Math.max(0, (scores.firstName || 0) - 60);
      scores.lastName = Math.max(0, (scores.lastName || 0) - 60);
    }
    // 7) <textarea> 更偏向 street1/fullAddress，不太可能是邮编/区号/姓名
    if (tag === "textarea") {
      if (scores.street1) scores.street1 += 25;
      if (scores.postalCode) scores.postalCode -= 40;
      if (scores.fullName) scores.fullName -= 35;
    }
    // 8) type="number" 仅允许匹配邮编/电话/区号，避免误伤数量或价格输入框
    if (type === "number") {
      for (const k of Object.keys(scores)) {
        if (k !== "postalCode" && k !== "phone" && k !== "phoneCountryCode") {
          delete scores[k];
        }
      }
    }
    // 9) 单字中文“省/市/区/名/姓”在长句中易误伤：若仅命中单字且文本超过 14 字符则降权
    const shortCheck = primaryHuman || attrText;
    if (shortCheck.length > 14) {
      for (const f of ["province", "city", "district", "firstName", "lastName"]) {
        if (scores[f] && scores[f] < 95 && !/(?:省|州|市|区|县|province|state|city|district|county|first|last|given|family|surname)/i.test(attrText)) {
          scores[f] *= 0.65;
        }
      }
    }

    // 选出最高分字段
    let bestType = null;
    let bestScore = 0;
    for (const [fType, sc] of Object.entries(scores)) {
      if (sc > bestScore) {
        bestScore = sc;
        bestType = fType;
      }
    }

    const minThreshold = 42;
    if (!bestType || bestScore < minThreshold) {
      return null;
    }

    return {
      fieldType: bestType,
      score: Math.round(bestScore),
      explicitAutocomplete,
      acMatchedType,
      isAmbiguousCnName: bestType === "firstName" && /名字/.test(primaryHuman) && !/\b(?:first|given)\b/i.test(allText),
      tagName: tag,
      humanText: [label, ariaLabel, placeholder, nearbyText].filter(Boolean).join(" ")
    };
  }

  /* ===== 表单级上下文纠偏与地址表单判定 ===== */
  function refineFormFields(items) {
    const refined = items.map(item => ({ ...item }));
    const types = new Set(refined.map(i => i.fieldType));

    // 1) 中文“名字”在表单没有“姓”时自动提升为 fullName
    if (!types.has("lastName")) {
      for (const item of refined) {
        if (item.isAmbiguousCnName) {
          item.fieldType = "fullName";
        }
      }
    }

    // 2) 同一表单连续出现两个 street1 时，第二个提升为 street2
    const street1Items = refined.filter(i => i.fieldType === "street1");
    if (street1Items.length >= 2 && !types.has("street2")) {
      street1Items[1].fieldType = "street2";
    }

    // 重新计算字段集合
    const finalTypes = new Set(refined.map(i => i.fieldType));
    const hasRegionBreakdown = finalTypes.has("province") || finalTypes.has("city") || finalTypes.has("district") || finalTypes.has("regionCombined");

    // 3) 如果表单没有任何省市区字段，且只有一个 street1（特别是 textarea 或标有“收货地址/完整地址”），提升为 fullAddress
    if (!hasRegionBreakdown && finalTypes.has("street1") && !finalTypes.has("street2")) {
      const target = refined.find(i => i.fieldType === "street1");
      if (target && (target.tagName === "textarea" || /(?:完整地址|收货地址|收件地址|邮寄地址|联系地址|家庭住址|full\s*address|delivery\s*address|shipping\s*address)/i.test(target.humanText || ""))) {
        target.fieldType = "fullAddress";
      }
    }

    const updatedTypes = new Set(refined.map(i => i.fieldType));
    let coreCount = 0;
    let hasExplicitAcCore = false;
    for (const item of refined) {
      if (CORE_ADDRESS_FIELDS.has(item.fieldType)) {
        coreCount++;
        if (item.explicitAutocomplete) hasExplicitAcCore = true;
      }
    }

    const isAddressForm =
      (coreCount >= 1 && updatedTypes.size >= 2) ||
      hasExplicitAcCore ||
      updatedTypes.has("fullAddress") ||
      updatedTypes.has("regionCombined");

    return {
      fields: refined,
      fieldTypes: updatedTypes,
      coreCount,
      isAddressForm
    };
  }

  /* ===== 检测表单语言（仅基于用户可见文本，不受英文 name/id 干扰） ===== */
  function detectFormLanguage(fieldDescriptors, pageContext = {}) {
    const visibleChunks = [];
    for (const d of fieldDescriptors || []) {
      if (d.label) visibleChunks.push(d.label);
      if (d.placeholder) visibleChunks.push(d.placeholder);
      if (d.ariaLabel) visibleChunks.push(d.ariaLabel);
      if (d.nearbyText) visibleChunks.push(d.nearbyText);
      if (Array.isArray(d.selectSample)) {
        for (const opt of d.selectSample.slice(0, 12)) {
          const t = typeof opt === "string" ? opt : opt?.text;
          if (t) visibleChunks.push(t);
        }
      }
    }

    const combined = visibleChunks.join(" ");
    const cjkChars = (combined.match(/[\u4e00-\u9fff\u3040-\u30ff]/g) || []).length;
    const enWords = (combined.match(/[a-zA-Z]{2,}/g) || []).length;

    if (cjkChars >= 2 && cjkChars * 1.5 >= enWords) return "zh";
    if (enWords >= 2 && cjkChars === 0) return "en";
    if (cjkChars > enWords) return "zh";
    if (enWords > cjkChars * 2) return "en";

    const docLang = cleanStr(pageContext.docLang).toLowerCase();
    if (docLang.startsWith("zh") || docLang.startsWith("ja")) return "zh";
    if (docLang.startsWith("en")) return "en";

    const title = cleanStr(pageContext.title);
    const titleCjk = (title.match(/[\u4e00-\u9fff\u3040-\u30ff]/g) || []).length;
    return titleCjk >= 2 ? "zh" : "en";
  }

  /* ===== 计算单个字段要填入的值 ===== */
  function stripDialCode(phone, dial) {
    const raw = cleanStr(phone);
    if (!raw) return "";
    if (!dial) return raw.replace(/^\+\d{1,3}[\s-]*/, "");
    const digits = dial.replace(/^\+/, "");
    return raw.replace(new RegExp(`^(?:\\+?${escapeRegex(digits)}|00${escapeRegex(digits)})[\\s-]*`), "");
  }

  function resolveFieldValue(fieldType, rawProfile, lang, formFieldTypes = new Set()) {
    const profile = normalizeProfile(rawProfile);
    const targetLang = lang === "en" ? "en" : "zh";
    const otherLang = targetLang === "en" ? "zh" : "en";
    const primary = profile[targetLang];
    const secondary = profile[otherLang];
    let usedFallback = false;

    const pick = (key) => {
      if (primary[key]) return primary[key];
      if (key === "country" && secondary.country) {
        const translated = translateCountry(secondary.country, targetLang);
        if (translated) return translated;
      }
      if (key === "province" && secondary.province) {
        const c = findCountry(primary.country || secondary.country);
        const translated = translateRegion(secondary.province, targetLang, c?.code);
        if (translated) return translated;
      }
      if (secondary[key]) {
        usedFallback = true;
        return secondary[key];
      }
      return "";
    };

    let value = "";
    switch (fieldType) {
      case "fullName":
        value = pick("fullName");
        break;
      case "firstName":
        value = pick("firstName");
        break;
      case "lastName":
        value = pick("lastName");
        break;
      case "company":
        value = pick("company");
        break;
      case "country":
        value = pick("country");
        break;
      case "province":
        value = pick("province");
        break;
      case "city": {
        const prov = pick("province");
        value = pick("city") || ((findCnProvince(prov)?.isMunicipality || findTwRegion(prov)?.isMunicipality) ? prov : "");
        break;
      }
      case "district":
        value = pick("district");
        break;
      case "postalCode":
        value = profile.postalCode;
        break;
      case "email":
        value = profile.email;
        break;
      case "phoneCountryCode":
        value = profile.phoneCountryCode || findCountry(pick("country"))?.dial || "+86";
        break;
      case "phone":
        value = formFieldTypes.has("phoneCountryCode")
          ? stripDialCode(profile.phone, profile.phoneCountryCode)
          : profile.phone;
        break;
      case "street1": {
        const s1 = pick("street1");
        const s2 = pick("street2");
        if (s1 && s2 && !formFieldTypes.has("street2")) {
          value = targetLang === "en" ? `${s1}, ${s2}` : `${s1} ${s2}`;
        } else {
          value = s1 || (!formFieldTypes.has("street2") ? s2 : "");
        }
        break;
      }
      case "street2":
        value = pick("street2");
        break;
      case "regionCombined": {
        const prov = pick("province");
        const city = pick("city");
        const dist = pick("district");
        const country = pick("country");
        if (targetLang === "zh") {
          const parts = [prov];
          if (city && city !== prov) parts.push(city);
          if (dist) parts.push(dist);
          value = parts.filter(Boolean).join(" ");
        } else {
          value = [city, prov && prov !== city ? prov : "", country].filter(Boolean).join(", ");
        }
        break;
      }
      case "fullAddress": {
        const prov = pick("province");
        const city = pick("city");
        const dist = pick("district");
        const s1 = pick("street1");
        const s2 = pick("street2");
        const country = pick("country");
        if (targetLang === "zh") {
          const parts = [prov];
          if (city && city !== prov) parts.push(city);
          if (dist) parts.push(dist);
          if (s1) parts.push(s1);
          if (s2) parts.push(s2);
          value = parts.filter(Boolean).join("");
        } else {
          const provPart = prov && prov !== city ? prov : "";
          const stateZip = [provPart || (!city ? prov : ""), profile.postalCode].filter(Boolean).join(" ");
          value = [s1, s2, dist, city, stateZip, country].filter(Boolean).join(", ");
        }
        break;
      }
      default:
        value = "";
    }

    return { value: cleanStr(value), usedFallback };
  }

  /* ===== <select> 下拉选项中英文智能匹配 ===== */
  function buildSelectCandidates(fieldType, rawValue, profile) {
    const val = cleanStr(rawValue);
    if (!val) return [];
    const set = new Set([val]);
    const p = profile ? normalizeProfile(profile) : null;

    if (fieldType === "country") {
      const c = findCountry(val) || findCountry(p?.zh?.country) || findCountry(p?.en?.country);
      if (c) {
        set.add(c.code);
        set.add(c.alpha3);
        set.add(c.en);
        set.add(c.zh);
        c.zhAliases.forEach(a => set.add(a));
        c.enAliases.forEach(a => set.add(a));
      }
    } else if (fieldType === "province") {
      const country = findCountry(p?.en?.country || p?.zh?.country);
      const reg = findRegion(val, country?.code) || findRegion(p?.zh?.province, country?.code) || findRegion(p?.en?.province, country?.code);
      if (reg) {
        if (reg.zh) set.add(reg.zh);
        if (reg.ja) set.add(reg.ja);
        if (reg.tradZh) set.add(reg.tradZh);
        if (reg.shortZh) set.add(reg.shortZh);
        if (reg.en) set.add(reg.en);
        if (Array.isArray(reg.enAliases)) reg.enAliases.forEach(a => set.add(a));
        if (reg.code) set.add(reg.code);
      }
      const stripped = stripCnRegionSuffix(val);
      if (stripped) set.add(stripped);
    } else if (fieldType === "city" || fieldType === "district") {
      const stripped = stripCnRegionSuffix(val);
      if (stripped) set.add(stripped);
      const enStripped = val.replace(/\s+(?:city|district|county|borough|township)$/i, "").trim();
      if (enStripped) set.add(enStripped);
    } else if (fieldType === "phoneCountryCode") {
      const digits = val.replace(/^\+/, "");
      if (digits) {
        set.add("+" + digits);
        set.add(digits);
        set.add("00" + digits);
      }
    }

    return [...set].filter(Boolean);
  }

  function matchSelectOption(options, fieldType, rawValue, profile) {
    const candidates = buildSelectCandidates(fieldType, rawValue, profile);
    if (!candidates.length || !Array.isArray(options) || !options.length) return -1;

    const normCandidates = candidates.map(c => ({
      raw: c,
      lower: c.toLowerCase(),
      norm: normKey(c)
    }));

    let bestIdx = -1;
    let bestScore = 0;

    for (let i = 0; i < options.length; i++) {
      const opt = options[i];
      if (!opt || opt.disabled) continue;
      const optText = cleanStr(opt.text);
      const optVal = cleanStr(opt.value);
      if (!optText && !optVal) continue;
      if (!optVal && /^(?:请选择|請選擇|选择|選擇|選択|select|choose|--|—)/i.test(optText)) continue;

      const textLower = optText.toLowerCase();
      const valLower = optVal.toLowerCase();
      const textNorm = normKey(optText);
      const textStrippedNorm = normKey(stripCnRegionSuffix(optText));
      const valNorm = normKey(optVal);

      let score = 0;
      for (const cand of normCandidates) {
        if (fieldType === "phoneCountryCode") {
          const digits = cand.raw.replace(/^\+/, "");
          if (optVal === "+" + digits || optVal === digits) score = Math.max(score, 100);
          else if (new RegExp(`\\+${escapeRegex(digits)}(?:\\D|$)`).test(optText)) score = Math.max(score, 95);
          continue;
        }
        if (valLower === cand.lower || textLower === cand.lower) {
          score = Math.max(score, 100);
        } else if (textNorm === cand.norm || (valNorm && valNorm === cand.norm)) {
          score = Math.max(score, 95);
        } else if (textStrippedNorm && textStrippedNorm === cand.norm && cand.norm.length >= 2) {
          score = Math.max(score, 90);
        } else if (cand.norm.length >= 2 && (textNorm.includes(cand.norm) || cand.norm.includes(textNorm)) && textNorm.length >= 2) {
          // 防止过短字符串误匹配（如 "IN" 命中 "China"）
          if (cand.raw.length <= 2 && /^[a-zA-Z]+$/.test(cand.raw)) continue;
          score = Math.max(score, 75);
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    return bestScore >= 75 ? bestIdx : -1;
  }

  const api = {
    ADDRESS_PROFILES_KEY,
    ADDRESS_SETTINGS_KEY,
    ADDRESS_PRESETS_SEEDED_KEY,
    DEFAULT_ADDRESS_SETTINGS,
    FIELD_LABELS,
    CORE_ADDRESS_FIELDS,
    COUNTRIES,
    CN_PROVINCES,
    US_STATES,
    JP_PREFECTURES,
    TW_REGIONS,
    PRESET_ADDRESS_TEMPLATES,
    cleanStr,
    findCountry,
    findCnProvince,
    findUsState,
    findJpPrefecture,
    findTwRegion,
    findRegion,
    translateCountry,
    translateRegion,
    splitChineseName,
    splitEnglishName,
    createEmptyProfile,
    normalizeProfile,
    normalizeProfiles,
    getPresetTemplates,
    createProfileFromPreset,
    seedPresetProfiles,
    normalizeSettings,
    hasLangContent,
    formatProfileSummary,
    parseAddressText,
    classifyFieldDescriptor,
    refineFormFields,
    detectFormLanguage,
    resolveFieldValue,
    matchSelectOption
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.addressCore = api;
})(typeof globalThis !== "undefined" ? globalThis : self);
