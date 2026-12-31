const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const core = require("../address-core.js");

function runUnitTests() {
  // 1. 中文带标签整段地址解析
  const zhLabeled = core.parseAddressText(
    "收货人：张三\n手机号：138-0013-8000\n地址：北京市朝阳区建国路88号院1号楼101室\n邮编：100022\n邮箱：zhangsan@example.com"
  );
  assert.equal(zhLabeled.ok, true, "带标签中文地址应解析成功");
  assert.equal(zhLabeled.detectedLang, "zh");
  assert.equal(zhLabeled.patch.zh.fullName, "张三");
  assert.equal(zhLabeled.patch.zh.lastName, "张");
  assert.equal(zhLabeled.patch.zh.firstName, "三");
  assert.equal(zhLabeled.patch.phone, "13800138000");
  assert.equal(zhLabeled.patch.phoneCountryCode, "+86");
  assert.equal(zhLabeled.patch.postalCode, "100022");
  assert.equal(zhLabeled.patch.email, "zhangsan@example.com");
  assert.equal(zhLabeled.patch.zh.country, "中国");
  assert.equal(zhLabeled.patch.zh.province, "北京市");
  assert.equal(zhLabeled.patch.zh.city, "北京市");
  assert.equal(zhLabeled.patch.zh.district, "朝阳区");
  assert.equal(zhLabeled.patch.zh.street1, "建国路88号院");
  assert.equal(zhLabeled.patch.zh.street2, "1号楼101室");
  assert.equal(zhLabeled.patch.en.country, "China", "应自动映射英文国家");
  assert.equal(zhLabeled.patch.en.province, "Beijing", "应自动映射英文省/直辖市");

  // 2. 中文纯文本（省略省/市后缀 + 复姓）
  const zhPlain = core.parseAddressText(
    "欧阳明月 13912345678 广东深圳南山区科技园南区高新南一道9号 518057"
  );
  assert.equal(zhPlain.ok, true);
  assert.equal(zhPlain.patch.zh.fullName, "欧阳明月");
  assert.equal(zhPlain.patch.zh.lastName, "欧阳");
  assert.equal(zhPlain.patch.zh.firstName, "明月");
  assert.equal(zhPlain.patch.zh.province, "广东省");
  assert.equal(zhPlain.patch.zh.city, "深圳市");
  assert.equal(zhPlain.patch.zh.district, "南山区");
  assert.equal(zhPlain.patch.postalCode, "518057");
  assert.equal(zhPlain.patch.en.province, "Guangdong");

  // 3. 英文多行美区地址解析
  const enUs = core.parseAddressText(
    "John Doe\n123 Main St Apt 4B\nSan Francisco, CA 94105\nUnited States\n+1 415-555-0199\njohn.doe@example.com"
  );
  assert.equal(enUs.ok, true, "美区英文地址应解析成功");
  assert.equal(enUs.detectedLang, "en");
  assert.equal(enUs.patch.en.fullName, "John Doe");
  assert.equal(enUs.patch.en.firstName, "John");
  assert.equal(enUs.patch.en.lastName, "Doe");
  assert.equal(enUs.patch.en.street1, "123 Main St");
  assert.equal(enUs.patch.en.street2, "Apt 4B");
  assert.equal(enUs.patch.en.city, "San Francisco");
  assert.equal(enUs.patch.en.province, "California");
  assert.equal(enUs.patch.en.country, "United States");
  assert.equal(enUs.patch.postalCode, "94105");
  assert.equal(enUs.patch.phoneCountryCode, "+1");
  assert.equal(enUs.patch.phone, "415-555-0199");
  assert.equal(enUs.patch.email, "john.doe@example.com");
  assert.equal(enUs.patch.zh.country, "美国", "应自动映射中文国家");
  assert.equal(enUs.patch.zh.province, "加利福尼亚州", "应自动映射中文州名");

  // 4. 英文单行中国地址解析
  const enCn = core.parseAddressText(
    "San Zhang, Room 101, Bldg 1, No. 88 Jianguo Road, Chaoyang District, Beijing 100022, China"
  );
  assert.equal(enCn.ok, true);
  assert.equal(enCn.patch.en.fullName, "San Zhang");
  assert.equal(enCn.patch.en.street2, "Room 101");
  assert.match(enCn.patch.en.street1, /Jianguo Road/);
  assert.equal(enCn.patch.en.district, "Chaoyang District");
  assert.equal(enCn.patch.en.province, "Beijing");
  assert.equal(enCn.patch.en.city, "Beijing");
  assert.equal(enCn.patch.postalCode, "100022");
  assert.equal(enCn.patch.en.country, "China");

  // 5. 字段识别（英文电商表单，含 Amazon 经典标签与严格排除）
  const enDescriptors = [
    { tagName: "input", type: "text", label: "Full name (First and Last name)", name: "fullName", id: "name" },
    { tagName: "input", type: "tel", label: "Phone number", name: "phone" },
    { tagName: "input", type: "email", label: "Email Address", name: "email" },
    { tagName: "select", type: "select", label: "Country/Region", name: "country", selectSample: [{ value: "US", text: "United States" }, { value: "CN", text: "China" }, { value: "GB", text: "United Kingdom" }, { value: "JP", text: "Japan" }] },
    { tagName: "input", type: "text", label: "Address", placeholder: "Street address, P.O. box, company name, c/o", name: "address1" },
    { tagName: "input", type: "text", label: "Address line 2", placeholder: "Apartment, suite, unit, building, floor, etc.", name: "address2" },
    { tagName: "input", type: "text", label: "City", name: "city" },
    { tagName: "select", type: "select", label: "Please select", name: "region_sel", selectSample: [{ value: "", text: "Select..." }, { value: "CA", text: "California" }, { value: "NY", text: "New York" }, { value: "TX", text: "Texas" }, { value: "OR", text: "Oregon" }] },
    { tagName: "input", type: "text", label: "ZIP Code", name: "zip" },
    // 以下为应排除的干扰字段
    { tagName: "input", type: "text", label: "Name on card", name: "cc-name" },
    { tagName: "input", type: "text", label: "Card number", name: "cardNumber" },
    { tagName: "input", type: "text", label: "CVV", name: "cvv" },
    { tagName: "input", type: "text", label: "Promo code", name: "coupon" },
    { tagName: "input", type: "text", label: "Address nickname", placeholder: "e.g. Home" },
    { tagName: "input", type: "password", label: "Password", name: "password" },
    { tagName: "input", type: "number", label: "Quantity", name: "qty" },
    { tagName: "input", type: "text", label: "Wallet Address", name: "eth_address" }
  ];

  const classifiedEn = enDescriptors
    .map(d => {
      const c = core.classifyFieldDescriptor(d);
      return c ? { ...c, desc: d } : null;
    })
    .filter(Boolean);

  assert.equal(classifiedEn.length, 9, "应精确识别 9 个地址字段并排除全部 8 个干扰字段");
  assert.deepEqual(
    classifiedEn.map(f => f.fieldType),
    ["fullName", "phone", "email", "country", "street1", "street2", "city", "province", "postalCode"]
  );
  const refinedEn = core.refineFormFields(classifiedEn);
  assert.equal(refinedEn.isAddressForm, true);
  assert.equal(core.detectFormLanguage(enDescriptors.slice(0, 9), { docLang: "" }), "en");

  // 6. 中文电商表单（即便 name/id 是英文，仍应正确判定为中文表单；且单“名字”无“姓”时升为 fullName）
  const zhDescriptors = [
    { tagName: "input", type: "text", label: "收货人名字", placeholder: "请输入姓名", name: "receiver_name" },
    { tagName: "input", type: "tel", label: "手机号码", placeholder: "请输入11位手机号", name: "mobile" },
    { tagName: "select", type: "select", label: "请选择", name: "prov", selectSample: [{ value: "", text: "请选择" }, { value: "110000", text: "北京市" }, { value: "310000", text: "上海市" }, { value: "440000", text: "广东省" }, { value: "330000", text: "浙江省" }] },
    { tagName: "input", type: "text", label: "城市", name: "city" },
    { tagName: "input", type: "text", label: "区/县", name: "district" },
    { tagName: "textarea", type: "textarea", label: "详细地址", placeholder: "街道、楼栋、门牌号", name: "street" },
    { tagName: "input", type: "text", label: "邮政编码", name: "postal_code" },
    // 干扰字段
    { tagName: "input", type: "text", label: "短信验证码", name: "smsCode" },
    { tagName: "input", type: "text", label: "买家留言", name: "remark" }
  ];

  const classifiedZh = zhDescriptors
    .map(d => {
      const c = core.classifyFieldDescriptor(d);
      return c ? { ...c, desc: d } : null;
    })
    .filter(Boolean);
  const refinedZh = core.refineFormFields(classifiedZh);
  assert.equal(refinedZh.isAddressForm, true);
  assert.equal(refinedZh.fields.length, 7, "应排除验证码与买家留言，仅识别 7 个地址字段");
  assert.deepEqual(
    refinedZh.fields.map(f => f.fieldType),
    ["fullName", "phone", "province", "city", "district", "street1", "postalCode"]
  );
  assert.equal(core.detectFormLanguage(zhDescriptors.slice(0, 7), { docLang: "en" }), "zh", "中文表单含英文 name 时应优先按可见标签判定为中文");

  // 7. 单一收货地址栏无省市区时应升级为 fullAddress 并拼装完整地址
  const singleAddrClassified = [
    core.classifyFieldDescriptor({ tagName: "input", type: "text", label: "收件人", name: "name" }),
    core.classifyFieldDescriptor({ tagName: "textarea", type: "textarea", label: "收货地址", name: "address" })
  ];
  const singleRefined = core.refineFormFields(singleAddrClassified);
  assert.equal(singleRefined.isAddressForm, true);
  assert.equal(singleRefined.fields[1].fieldType, "fullAddress");

  // 8. 字段值解析与 <select> 跨语言匹配
  const bilingualProfile = core.normalizeProfile({
    label: "家里",
    isDefault: true,
    phoneCountryCode: "+86",
    phone: "13800138000",
    postalCode: "100022",
    email: "san@example.com",
    zh: {
      fullName: "张三",
      country: "中国",
      province: "北京市",
      city: "北京市",
      district: "朝阳区",
      street1: "建国路88号院",
      street2: "1号楼101室"
    },
    en: {
      fullName: "San Zhang",
      country: "China",
      province: "Beijing",
      city: "Beijing",
      district: "Chaoyang District",
      street1: "No. 88 Jianguo Road",
      street2: "Bldg 1, Room 101"
    }
  });

  // 无 street2 字段时应自动合并 street1 + street2
  assert.equal(
    core.resolveFieldValue("street1", bilingualProfile, "zh", new Set(["province", "city", "district", "street1"])).value,
    "建国路88号院 1号楼101室"
  );
  assert.equal(
    core.resolveFieldValue("street1", bilingualProfile, "en", new Set(["province", "city", "street1"])).value,
    "No. 88 Jianguo Road, Bldg 1, Room 101"
  );
  // 有 street2 字段时分开返回
  assert.equal(
    core.resolveFieldValue("street1", bilingualProfile, "en", new Set(["street1", "street2"])).value,
    "No. 88 Jianguo Road"
  );
  assert.equal(
    core.resolveFieldValue("street2", bilingualProfile, "en", new Set(["street1", "street2"])).value,
    "Bldg 1, Room 101"
  );
  // 完整地址组装
  assert.equal(
    core.resolveFieldValue("fullAddress", bilingualProfile, "zh", new Set(["fullName", "fullAddress"])).value,
    "北京市朝阳区建国路88号院1号楼101室"
  );

  // <select> 跨语言匹配
  const countryOpts = [
    { value: "", text: "Select Country" },
    { value: "US", text: "United States" },
    { value: "CN", text: "People's Republic of China" },
    { value: "JP", text: "Japan" }
  ];
  assert.equal(core.matchSelectOption(countryOpts, "country", "中国", bilingualProfile), 2, "中文“中国”应匹配英文下拉 CN/PRC");

  const usStateOpts = [
    { value: "", text: "State" },
    { value: "CA", text: "California" },
    { value: "NY", text: "New York" }
  ];
  assert.equal(core.matchSelectOption(usStateOpts, "province", "加利福尼亚州", null), 1, "中文“加利福尼亚州”应匹配 CA/California");

  const dialOpts = [
    { value: "+1", text: "United States (+1)" },
    { value: "+86", text: "China (+86)" }
  ];
  assert.equal(core.matchSelectOption(dialOpts, "phoneCountryCode", "+86", bilingualProfile), 1, "区号 +86 应精准命中");

  // 9. 登录页不应被判定为地址表单
  const loginFields = [
    core.classifyFieldDescriptor({ tagName: "input", type: "text", label: "用户名", name: "username" }),
    core.classifyFieldDescriptor({ tagName: "input", type: "password", label: "密码", name: "password" }),
    core.classifyFieldDescriptor({ tagName: "input", type: "text", label: "验证码", name: "captcha" })
  ].filter(Boolean);
  assert.equal(loginFields.length, 0, "登录页不应识别出任何地址字段");

  // 10. 日本、台湾、美国免税三套预设模板与幂等预置逻辑
  const presets = core.getPresetTemplates();
  assert.deepEqual(
    presets.map(t => t.presetId),
    ["jp-tokyo", "tw-taipei", "us-tax-free"],
    "应内置日本、台湾、美国免税三套预设模板"
  );

  // 首次安装（空档案）自动预置 3 套，默认第一套
  const firstSeed = core.seedPresetProfiles([], []);
  assert.equal(firstSeed.changed, true);
  assert.equal(firstSeed.profilesChanged, true);
  assert.equal(firstSeed.addedCount, 3);
  assert.equal(firstSeed.profiles.length, 3);
  assert.equal(firstSeed.profiles[0].presetId, "jp-tokyo");
  assert.equal(firstSeed.profiles[0].isDefault, true);
  assert.equal(firstSeed.profiles[1].presetId, "tw-taipei");
  assert.equal(firstSeed.profiles[1].isDefault, false);
  assert.equal(firstSeed.profiles[2].presetId, "us-tax-free");
  assert.equal(firstSeed.profiles[2].isDefault, false);
  assert.equal(firstSeed.profiles[2].en.province, "Oregon");
  assert.equal(firstSeed.profiles[2].postalCode, "97205");
  assert.equal(firstSeed.profiles[0].postalCode, "100-0004");
  assert.equal(firstSeed.profiles[1].postalCode, "110");

  // 再次预置保持幂等，不重复追加
  const secondSeed = core.seedPresetProfiles(firstSeed.profiles, firstSeed.seededPresetIds);
  assert.equal(secondSeed.changed, false);
  assert.equal(secondSeed.addedCount, 0);
  assert.equal(secondSeed.profiles.length, 3);

  // 删除某套预设模板后不应再次强制复活
  const afterDelete = firstSeed.profiles.filter(p => p.presetId !== "tw-taipei");
  const afterDeleteSeed = core.seedPresetProfiles(afterDelete, firstSeed.seededPresetIds);
  assert.equal(afterDeleteSeed.changed, false);
  assert.equal(afterDeleteSeed.profiles.length, 2);

  // 老用户已有自定义默认地址时，增量追加 3 套预设并保留原默认地址
  const existingCustom = core.normalizeProfiles([
    { id: "custom_home", label: "家里", isDefault: true, zh: { fullName: "张三", country: "中国", province: "北京市", street1: "建国路88号" } }
  ]);
  const upgradeSeed = core.seedPresetProfiles(existingCustom, []);
  assert.equal(upgradeSeed.profiles.length, 4);
  assert.equal(upgradeSeed.profiles[0].id, "custom_home");
  assert.equal(upgradeSeed.profiles[0].isDefault, true, "升级追加预设模板不应改变老用户原有默认地址");
  assert.equal(upgradeSeed.profiles.filter(p => p.isDefault).length, 1);

  // 基于已有模板新建副本时自动生成不冲突名称与新 ID
  const dupUs = core.createProfileFromPreset("us-tax-free", {
    useFixedId: false,
    existingProfiles: firstSeed.profiles
  });
  assert.notEqual(dupUs.id, firstSeed.profiles[2].id);
  assert.equal(dupUs.label, "美国免税 · 俄勒冈 2");

  // 11. 日本、台湾、美国免税三套模板的表单识别、语言判定与下拉框跨语言匹配
  const jpProfile = firstSeed.profiles[0];
  const twProfile = firstSeed.profiles[1];
  const usProfile = firstSeed.profiles[2];

  // 日本日文表单（含都道府县、市区町村、番地、建物名、郵便番号，且应排除フリガナ假名框）
  const jpFormDescs = [
    { tagName: "input", type: "text", label: "お名前", name: "name" },
    { tagName: "input", type: "text", label: "フリガナ", name: "kana" },
    { tagName: "input", type: "text", label: "郵便番号", name: "zip" },
    {
      tagName: "select", type: "select", label: "都道府県", name: "pref",
      selectSample: [
        { value: "", text: "選択してください" },
        { value: "01", text: "北海道" },
        { value: "13", text: "東京都" },
        { value: "26", text: "京都府" },
        { value: "27", text: "大阪府" }
      ]
    },
    { tagName: "input", type: "text", label: "市区町村", name: "city" },
    { tagName: "input", type: "text", label: "番地", name: "addr1" },
    { tagName: "input", type: "text", label: "建物名・部屋番号", name: "addr2" },
    { tagName: "input", type: "tel", label: "電話番号", name: "tel" }
  ];
  const jpClassified = jpFormDescs.map(d => {
    const c = core.classifyFieldDescriptor(d);
    return c ? { ...c, desc: d } : null;
  }).filter(Boolean);
  assert.deepEqual(
    jpClassified.map(f => f.fieldType),
    ["fullName", "postalCode", "province", "city", "street1", "street2", "phone"],
    "日文表单应精准识别 7 项并排除フリガナ假名框"
  );
  assert.equal(core.detectFormLanguage(jpFormDescs, { docLang: "ja" }), "zh");
  assert.equal(
    core.matchSelectOption(jpFormDescs[3].selectSample, "province", jpProfile.zh.province, jpProfile),
    2,
    "简体“东京都”应精准匹配日文下拉选项“東京都”"
  );
  assert.equal(
    core.matchSelectOption(
      [{ value: "", text: "Prefecture" }, { value: "JP-13", text: "Tokyo" }, { value: "JP-27", text: "Osaka" }],
      "province",
      jpProfile.en.province,
      jpProfile
    ),
    1,
    "英文“Tokyo”应精准匹配 JP-13 / Tokyo"
  );

  // 台湾繁体表单（含縣市、鄉鎮市區、郵遞區號、詳細地址、門牌樓層）
  const twFormDescs = [
    { tagName: "input", type: "text", label: "收件人姓名", name: "receiver" },
    { tagName: "input", type: "tel", label: "手機號碼", name: "mobile" },
    {
      tagName: "select", type: "select", label: "國家/地區", name: "country",
      selectSample: [
        { value: "", text: "請選擇" },
        { value: "TW", text: "台灣" },
        { value: "JP", text: "日本" },
        { value: "US", text: "美國" },
        { value: "HK", text: "香港" }
      ]
    },
    {
      tagName: "select", type: "select", label: "縣市", name: "county",
      selectSample: [
        { value: "", text: "請選擇" },
        { value: "TPE", text: "臺北市" },
        { value: "NWT", text: "新北市" },
        { value: "TXG", text: "臺中市" },
        { value: "KHH", text: "高雄市" }
      ]
    },
    {
      tagName: "select", type: "select", label: "鄉鎮市區", name: "town",
      selectSample: [
        { value: "", text: "請選擇" },
        { value: "106", text: "大安區" },
        { value: "110", text: "信義區" }
      ]
    },
    { tagName: "input", type: "text", label: "郵遞區號", name: "zipcode" },
    { tagName: "input", type: "text", label: "詳細地址", name: "addr1" },
    { tagName: "input", type: "text", label: "樓層", name: "addr2" }
  ];
  const twClassified = twFormDescs.map(d => {
    const c = core.classifyFieldDescriptor(d);
    return c ? { ...c, desc: d } : null;
  }).filter(Boolean);
  assert.deepEqual(
    twClassified.map(f => f.fieldType),
    ["fullName", "phone", "country", "province", "district", "postalCode", "street1", "street2"],
    "台湾繁体表单应精准识别全部 8 项字段"
  );
  assert.equal(
    core.matchSelectOption(twFormDescs[2].selectSample, "country", twProfile.zh.country, twProfile),
    1,
    "简体“中国台湾”应精准匹配繁体“台灣”"
  );
  assert.equal(
    core.matchSelectOption(twFormDescs[3].selectSample, "province", twProfile.zh.province, twProfile),
    1,
    "简体“台北市”应精准匹配繁体“臺北市”"
  );
  assert.equal(
    core.matchSelectOption(twFormDescs[4].selectSample, "district", twProfile.zh.district, twProfile),
    2,
    "简体“信义区”应精准匹配繁体“信義區”"
  );
  // 台湾英文摘要与完整地址不应重复出现 "Taipei, Taipei"
  assert.doesNotMatch(core.formatProfileSummary(twProfile, "en"), /Taipei,\s*Taipei/);
  assert.doesNotMatch(
    core.resolveFieldValue("fullAddress", twProfile, "en", new Set(["fullAddress"])).value,
    /Taipei,\s*Taipei/
  );

  // 美国免税（俄勒冈州）英文下拉匹配与标准完整地址拼装
  assert.equal(
    core.matchSelectOption(
      [{ value: "", text: "State" }, { value: "CA", text: "California" }, { value: "OR", text: "Oregon" }],
      "province",
      usProfile.en.province,
      usProfile
    ),
    2,
    "俄勒冈州应精准匹配 OR / Oregon"
  );
  assert.equal(
    core.resolveFieldValue("fullAddress", usProfile, "en", new Set(["fullAddress"])).value,
    "1000 SW Broadway, Suite 400, Portland, Oregon 97205, United States"
  );

  // 日/台英文整段地址智能粘贴解析
  const parsedJpEn = core.parseAddressText("Kenji Sato\n1-6-1 Otemachi, Room 302\nChiyoda-ku, Tokyo 100-0004\nJapan");
  assert.equal(parsedJpEn.ok, true);
  assert.equal(parsedJpEn.patch.en.country, "Japan");
  assert.equal(parsedJpEn.patch.en.province, "Tokyo");
  assert.equal(parsedJpEn.patch.zh.province, "东京都");
  assert.equal(parsedJpEn.patch.postalCode, "100-0004");

  const parsedTwEn = core.parseAddressText("Zhiming Lin\nNo. 100 Songren Rd\nXinyi District, Taipei 110\nTaiwan");
  assert.equal(parsedTwEn.ok, true);
  assert.equal(parsedTwEn.patch.en.country, "Taiwan");
  assert.equal(parsedTwEn.patch.en.province, "Taipei");
  assert.equal(parsedTwEn.patch.zh.province, "台北市");
  assert.equal(parsedTwEn.patch.postalCode, "110");

  console.log("全部中英文地址识别、预设模板、跨语言映射与防误判单元测试通过！");
}

function tryLoadPlaywright() {
  try {
    return require(process.env.PLAYWRIGHT_MODULE || "playwright");
  } catch {
    return null;
  }
}

function startMockFormServer() {
  const pages = {
    "/us-billing": `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>US Checkout</title></head><body>
      <form id="billing-form">
        <label for="fn">Full name (First and Last name)</label><input id="fn" name="fullName" type="text">
        <label for="country">Country/Region</label>
        <select id="country" name="country">
          <option value="">Select Country</option>
          <option value="JP">Japan</option>
          <option value="TW">Taiwan</option>
          <option value="US">United States</option>
        </select>
        <label for="s1">Street address</label><input id="s1" name="address1" type="text">
        <label for="s2">Address line 2</label><input id="s2" name="address2" type="text">
        <label for="city">City</label><input id="city" name="city" type="text">
        <label for="state">State</label>
        <select id="state" name="state">
          <option value="">Select State</option>
          <option value="CA">California</option>
          <option value="OR">Oregon</option>
          <option value="NY">New York</option>
        </select>
        <label for="zip">ZIP Code</label><input id="zip" name="zip" type="text">
        <label for="phone">Phone number</label><input id="phone" name="phone" type="tel">
      </form>
    </body></html>`,
    "/jp-form": `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>お届け先住所</title></head><body>
      <form id="jp-address">
        <label for="name">お名前</label><input id="name" name="name" type="text">
        <label for="kana">フリガナ</label><input id="kana" name="kana" type="text">
        <label for="zip">郵便番号</label><input id="zip" name="postal" type="text">
        <label for="pref">都道府県</label>
        <select id="pref" name="pref">
          <option value="">選択してください</option>
          <option value="01">北海道</option>
          <option value="13">東京都</option>
          <option value="27">大阪府</option>
        </select>
        <label for="city">市区町村</label><input id="city" name="city" type="text">
        <label for="a1">番地</label><input id="a1" name="addr1" type="text">
        <label for="a2">建物名・部屋番号</label><input id="a2" name="addr2" type="text">
        <label for="tel">電話番号</label><input id="tel" name="tel" type="tel">
      </form>
    </body></html>`,
    "/tw-form": `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>收件地址</title></head><body>
      <form id="tw-address">
        <label for="rc">收件人姓名</label><input id="rc" name="receiver" type="text">
        <label for="mb">手機號碼</label><input id="mb" name="mobile" type="tel">
        <label for="ct">國家/地區</label>
        <select id="ct" name="country">
          <option value="">請選擇</option>
          <option value="TW">台灣</option>
          <option value="JP">日本</option>
          <option value="US">美國</option>
          <option value="HK">香港</option>
        </select>
        <label for="co">縣市</label>
        <select id="co" name="county">
          <option value="">請選擇</option>
          <option value="TPE">臺北市</option>
          <option value="NWT">新北市</option>
          <option value="TXG">臺中市</option>
          <option value="KHH">高雄市</option>
        </select>
        <label for="tw">鄉鎮市區</label>
        <select id="tw" name="town">
          <option value="">請選擇</option>
          <option value="106">大安區</option>
          <option value="110">信義區</option>
        </select>
        <label for="zp">郵遞區號</label><input id="zp" name="zipcode" type="text">
        <label for="ad1">詳細地址</label><input id="ad1" name="addr1" type="text">
        <label for="ad2">樓層</label><input id="ad2" name="addr2" type="text">
      </form>
    </body></html>`
  };
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const html = pages[req.url];
      if (!html) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function runBrowserIntegration() {
  const playwright = tryLoadPlaywright();
  if (!playwright) return;

  const root = path.resolve(__dirname, "..");
  const { server, baseUrl } = await startMockFormServer();
  let context;
  try {
    context = await playwright.chromium.launchPersistentContext("", {
      headless: true,
      executablePath: process.env.CHROMIUM_PATH,
      viewport: { width: 1280, height: 800 },
      args: [
        "--disable-extensions-except=" + root,
        "--load-extension=" + root,
        "--no-proxy-server"
      ]
    });
    context.setDefaultTimeout(8000);
    await context.route(/^https?:\/\/(?!127\.0\.0\.1(?::\d+)?\/)/, route => route.abort());

    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const extUrl = file => new URL("/" + file, worker.url()).href;

    const errors = [];
    const page = await context.newPage();
    page.on("pageerror", err => errors.push(err.message));

    // 1. 验证弹窗首次打开即展示 3 套预设模板（日本、台湾、美国免税）
    await page.setViewportSize({ width: 604, height: 524 });
    await page.goto(extUrl("popup.html"));
    await page.locator("#home-address-hint").filter({ hasText: "已存 3 套地址" }).waitFor();
    await page.locator('.nav-item[data-tab="address"]').click();
    await page.locator("#addr-profile-count").filter({ hasText: "3 套" }).waitFor();
    assert.deepEqual(
      await page.locator("#addr-profile-list .addr-item-name").allTextContents(),
      ["日本 · 东京都", "台湾 · 台北市", "美国免税 · 俄勒冈"]
    );
    assert.ok(await page.locator(".panes").evaluate(el => el.scrollWidth <= el.clientWidth));

    // 2. 验证智能地址簿预设模板 chips、删除不复活、单点恢复、新建副本与全清空一键恢复
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(extUrl("address-book.html"));
    await page.locator("#profile-count").filter({ hasText: "3 套" }).waitFor();
    assert.equal(await page.locator("#preset-list .preset-chip.is-added").count(), 3);

    // 删除「台湾 · 台北市」并刷新确认不会强制复活
    await page.locator(".profile-item", { hasText: "台湾 · 台北市" }).click();
    await page.locator("#delete-profile-btn").click();
    await page.locator("#profile-count").filter({ hasText: "2 套" }).waitFor();
    await page.reload();
    await page.locator("#profile-count").filter({ hasText: "2 套" }).waitFor();
    assert.equal(await page.locator('#preset-list .preset-chip[data-preset-id="tw-taipei"].is-added').count(), 0);

    // 点击「台湾 · 台北」芯片一键重新添加
    await page.locator('#preset-list .preset-chip[data-preset-id="tw-taipei"]').click();
    await page.locator("#profile-count").filter({ hasText: "3 套" }).waitFor();

    // 点击已存在的「美国免税 · 俄勒冈」芯片基于模板新建副本
    await page.locator('#preset-list .preset-chip[data-preset-id="us-tax-free"]').click();
    await page.locator("#profile-count").filter({ hasText: "4 套" }).waitFor();
    assert.equal(await page.locator("#f-label").inputValue(), "美国免税 · 俄勒冈 2");

    // 全部删除后点空态一键恢复 3 套默认模板
    for (let i = 0; i < 4; i++) {
      await page.locator("#delete-profile-btn").click();
    }
    await page.locator("#profile-count").filter({ hasText: "0 套" }).waitFor();
    await page.locator(".profile-empty button").click();
    await page.locator("#profile-count").filter({ hasText: "3 套" }).waitFor();

    // 360px 窄屏无横向溢出
    await page.setViewportSize({ width: 360, height: 720 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.setViewportSize({ width: 1280, height: 800 });

    // 3. 真实内容脚本填表验证：美国免税英文账单表单 + 一键撤销
    const fillPage = await context.newPage();
    fillPage.on("pageerror", err => errors.push(err.message));
    await fillPage.goto(`${baseUrl}/us-billing`);
    const barHost = fillPage.locator("#quiet-play-address-bar-host");
    await barHost.waitFor();
    await barHost.locator('select[data-ref="select"]').selectOption("preset_us_tax_free");
    await barHost.locator('button[data-ref="fill"]').click();
    await barHost.locator('[data-ref="statusText"]').filter({ hasText: "已按英文补齐 8 项" }).waitFor();
    assert.equal(await fillPage.locator("#fn").inputValue(), "Alex Chen");
    assert.equal(await fillPage.locator("#country").inputValue(), "US");
    assert.equal(await fillPage.locator("#s1").inputValue(), "1000 SW Broadway");
    assert.equal(await fillPage.locator("#s2").inputValue(), "Suite 400");
    assert.equal(await fillPage.locator("#city").inputValue(), "Portland");
    assert.equal(await fillPage.locator("#state").inputValue(), "OR");
    assert.equal(await fillPage.locator("#zip").inputValue(), "97205");
    assert.equal(await fillPage.locator("#phone").inputValue(), "503-555-0148");
    await barHost.locator('button[data-ref="undoBtn"]').click();
    assert.equal(await fillPage.locator("#zip").inputValue(), "");

    // 4. 真实内容脚本填表验证：日本日文表单（含都道府县下拉与排除フリガナ）
    await fillPage.goto(`${baseUrl}/jp-form`);
    await barHost.waitFor();
    await barHost.locator('select[data-ref="select"]').selectOption("preset_jp_tokyo");
    await barHost.locator('button[data-ref="fill"]').click();
    await barHost.locator('[data-ref="statusText"]').filter({ hasText: "已按中文补齐 7 项" }).waitFor();
    assert.equal(await fillPage.locator("#name").inputValue(), "佐藤健二");
    assert.equal(await fillPage.locator("#kana").inputValue(), "", "不应误填フリガナ假名框");
    assert.equal(await fillPage.locator("#zip").inputValue(), "100-0004");
    assert.equal(await fillPage.locator("#pref").inputValue(), "13");
    assert.equal(await fillPage.locator("#city").inputValue(), "千代田区");
    assert.equal(await fillPage.locator("#a1").inputValue(), "大手町1-6-1");
    assert.equal(await fillPage.locator("#a2").inputValue(), "302室");
    assert.equal(await fillPage.locator("#tel").inputValue(), "03-5555-0192");

    // 5. 真实内容脚本填表验证：台湾繁体表单（含國家/地區、縣市、鄉鎮市區跨简繁下拉匹配）
    await fillPage.goto(`${baseUrl}/tw-form`);
    await barHost.waitFor();
    await barHost.locator('select[data-ref="select"]').selectOption("preset_tw_taipei");
    await barHost.locator('button[data-ref="fill"]').click();
    await barHost.locator('[data-ref="statusText"]').filter({ hasText: "已按中文补齐 8 项" }).waitFor();
    assert.equal(await fillPage.locator("#rc").inputValue(), "林志明");
    assert.equal(await fillPage.locator("#mb").inputValue(), "0900-555-123");
    assert.equal(await fillPage.locator("#ct").inputValue(), "TW");
    assert.equal(await fillPage.locator("#co").inputValue(), "TPE");
    assert.equal(await fillPage.locator("#tw").inputValue(), "110");
    assert.equal(await fillPage.locator("#zp").inputValue(), "110");
    assert.equal(await fillPage.locator("#ad1").inputValue(), "松仁路100号");
    assert.equal(await fillPage.locator("#ad2").inputValue(), "6楼");

    assert.deepEqual(errors, []);
    console.log("地址自动填表浏览器集成测试通过（日本/台湾/美国免税预设自动初始化、管理与真实表单补齐）！");
  } finally {
    await context?.close();
    server.close();
  }
}

runUnitTests();
runBrowserIntegration().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
