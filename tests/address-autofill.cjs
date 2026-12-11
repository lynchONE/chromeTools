const assert = require("node:assert/strict");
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

  console.log("全部中英文地址识别、解析、跨语言映射与防误判单元测试通过！");
}

runUnitTests();
