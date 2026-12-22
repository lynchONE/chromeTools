const assert = require("node:assert/strict");
const zlib = require("node:zlib");
const docExtract = require("../coin-doc-extract.js");
const parser = require("../coin-parser.js");

async function runUnitTests() {
  // 1. 测试列表页解析、进度统计公告过滤及下一页识别
  const sampleListHtml = `
    <font class="newslist_style"><a href="/huobijinyinju/147948/147964/2026111915213110085/index.html" title="关于中国京剧艺术普通纪念币（丑角）预约数量、兑换数量的公告（2026年11月18日）">进度公告</a></font><span class="hui12">2026-11-19</span>
    <font class="newslist_style"><a href="/huobijinyinju/147948/147964/2026102718181999359/index.html" title="true">中国人民银行公告﹝2026﹞第28号</a></font><span class="hui12">2026-10-27</span>
    <a tagname="/huobijinyinju/147948/147964/22786-2.html" class="pagingNormal">下一页</a>
  `;
  const parsedList = parser.parseListPage(sampleListHtml, "ordinary", parser.PBC_CHANNELS.ordinary.url);
  assert.equal(parsedList.entries.length, 2, "应解析出 2 条列表记录");
  assert.equal(parsedList.entries[0].isProgressReport, true, "每日进度公告应标记为过滤项");
  assert.equal(parsedList.entries[1].isProgressReport, false, "正式发行公告不应被过滤");
  assert.equal(parsedList.entries[1].title, "中国人民银行公告﹝2026﹞第28号", "title='true' 时应回退使用链接文本");
  assert.equal(parsedList.nextPageUrl, "https://www.pbc.gov.cn/huobijinyinju/147948/147964/22786-2.html");

  // 2. 测试普通纪念币公告正文 HTML 解析（含京剧行当自动识别与附件提取）
  const sampleDetailHtml = `
    <div id="zoom">
      <p>中国人民银行定于2026年11月24日发行中国京剧艺术普通纪念币一枚。</p>
      <p>背面主图案为中国京剧艺术中丑角形象，并刊面额“5元”字样。</p>
      <p>中国京剧艺术普通纪念币面额为5元，直径为30毫米，材质为黄铜合金，发行数量为6000万枚。</p>
      <p>中国京剧艺术普通纪念币采取预约兑换方式发行。具体工作安排见附件3。</p>
      <p>附件：<a href="/huobijinyinju/147948/147964/2026102718181999359/work.pdf">中国京剧艺术普通纪念币发行工作安排</a></p>
    </div>
  `;
  const coin = parser.parseAnnouncementHtml(sampleDetailHtml, {
    title: "中国人民银行公告﹝2026﹞第28号",
    url: "https://www.pbc.gov.cn/huobijinyinju/147948/147964/2026102718181999359/index.html",
    publishDate: "2026-10-27",
    channel: "ordinary"
  });
  assert.equal(coin.id, "pbc-2026-28");
  assert.equal(coin.name, "中国京剧艺术普通纪念币（丑角）");
  assert.equal(coin.category, "ordinary");
  assert.equal(coin.issueDate, "2026-11-24");
  assert.equal(coin.denomination, "5元");
  assert.equal(coin.diameter, "30毫米");
  assert.equal(coin.material, "黄铜合金");
  assert.equal(coin.issuanceVolume, "6000万枚");
  assert.equal(coin.workArrangementUrl, "https://www.pbc.gov.cn/huobijinyinju/147948/147964/2026102718181999359/work.pdf");

  // 3. 测试《发行工作安排》文本解析（跨年日期、预约/核实/兑换期、限额、32 地区银行表）
  const sampleWorkText = `
    附件3 发行工作安排
    一、承办预约兑换工作的银行业金融机构
    地区 承办银行
    北京市 中国工商银行、中国建设银行
    上海市 中国工商银行、交通银行、中国邮政储蓄银行
    广东省 中国工商银行、中国农业银行、中国邮政储蓄银行
    深圳市 中国工商银行、交通银行、中国邮政储蓄银行、华夏银行、浦发银行
    陕西省 中国建设银行、交通银行、陕西省农村信用社联合社
    二、各地预约分配数量公布
    2026年12月20日前，中国人民银行分支机构公布分配数量。
    三、预约安排
    承办银行于2026年12月29日至2027年1月2日办理预约业务，线上22时开始。
    四、预约核实期安排
    2027年1月5日至1月7日为预约核实期。
    五、兑换安排
    承办银行于2027年1月8日至1月14日办理预约兑换。
    六、预约兑换限额
    每人预约、兑换限额为20枚。纪念钞每人预约、兑换限额为20张。
    七、身份证件要求
    必须为第二代居民身份证原件，且被代办人数不超过5人。
  `;
  const work = parser.parseWorkArrangement(sampleWorkText, 2026);
  assert.equal(work.quotaPublishDate, "2026-12-20");
  assert.equal(work.reserveStart, "2026-12-29");
  assert.equal(work.reserveEnd, "2027-01-02");
  assert.match(work.reserveTimeNote, /22时/);
  assert.equal(work.verifyStart, "2027-01-05");
  assert.equal(work.verifyEnd, "2027-01-07");
  assert.equal(work.exchangeStart, "2027-01-08");
  assert.equal(work.exchangeEnd, "2027-01-14");
  assert.equal(work.limitPerPerson, "20枚 / 20张");
  assert.deepEqual(work.bankMap["北京市"], ["中国工商银行", "中国建设银行"]);
  assert.deepEqual(work.bankMap["深圳市"], ["中国工商银行", "交通银行", "中国邮政储蓄银行", "华夏银行", "浦发银行"]);
  assert.deepEqual(work.bankMap["陕西省"], ["中国建设银行", "交通银行", "陕西省农村信用社联合社"]);

  const newYear = parser.parseWorkArrangement(sampleWorkText
    .replace("上海市 中国工商银行、交通银行、中国邮政储蓄银行", "安徽省 中国工商银行、中国农业银行、交通银行、中国邮政储蓄银行、徽商银行")
    .replace("20枚。纪念钞每人预约、兑换限额为20张", "10枚/张"), 2026);
  assert.deepEqual(newYear.bankMap["安徽省"], ["中国工商银行", "中国农业银行", "交通银行", "中国邮政储蓄银行", "徽商银行"]);
  assert.equal(newYear.limitPerPerson, "10枚 / 10张");
  const cached = parser.withBankSchedule({ id: "pbc-2026-31", limitPerPerson: "10枚" });
  assert.equal(cached.limitPerPerson, "10枚 / 10张");
  assert.match(cached.reserveTimeNote, /22:00.*22:30/);
  assert.equal(parser.reservationBadge(cached, Date.parse("2026-12-22T21:59:59+08:00")), "22:00 开约");
  assert.equal(parser.reservationBadge(cached, Date.parse("2026-12-22T22:00:00+08:00")), "币已开约，钞 22:30");
  assert.equal(parser.reservationBadge(cached, Date.parse("2026-12-22T22:30:00+08:00")), "预约中");
  assert.equal(parser.withBankSchedule(coin), coin);

  // 4. 测试合成最小 PDF（FlateDecode + ToUnicode CMap + 跨 BT 同基线拼接 + 页脚过滤）
  const cmapStream = zlib.deflateSync(Buffer.from(
    "begincmap\n2 beginbfchar\n<0001> <9884>\n<0002> <7EA6>\nendbfchar\n1 beginbfrange\n<0010> <0019> <0030>\nendbfrange\nendcmap",
    "latin1"
  ));
  const contentStream = zlib.deflateSync(Buffer.from(
    "BT /F1 12 Tf 1 0 0 1 72 700 Tm <00010002> Tj ET\n" +
    "BT /F1 12 Tf 1 0 0 1 110 700 Tm <0012001000120016> Tj ET\n" +
    "BT /F1 10 Tf 1 0 0 1 290 40 Tm <0011> Tj ET\n",
    "latin1"
  ));
  const pdfBuf = Buffer.concat([
    Buffer.from("%PDF-1.4\n1 0 obj << /Type /Page /Resources << /Font << /F1 2 0 R >> >> /Contents 4 0 R >> endobj\n", "latin1"),
    Buffer.from("2 0 obj << /Type /Font /ToUnicode 3 0 R >> endobj\n", "latin1"),
    Buffer.from(`3 0 obj << /Length ${cmapStream.length} /Filter /FlateDecode >> stream\n`, "latin1"),
    cmapStream,
    Buffer.from("\nendstream endobj\n", "latin1"),
    Buffer.from(`4 0 obj << /Length ${contentStream.length} /Filter /FlateDecode >> stream\n`, "latin1"),
    contentStream,
    Buffer.from("\nendstream endobj\n%%EOF", "latin1")
  ]);
  const extractedPdf = await docExtract.extractAttachmentText(pdfBuf, "test.pdf");
  assert.equal(extractedPdf, "预约2026", "PDF 应正确按 ToUnicode 解码、跨 BT 同基线拼接并跳过底部页脚页码");

  // 5. 测试合并结果、日历事件展开与标准 .ics 导出
  const merged = parser.mergeWorkArrangement(coin, work, true);
  assert.equal(merged.parseStatus, "full");
  const events = parser.buildCalendarEvents([merged]);
  assert.equal(events.length, 4, "应展开预约期、核实期、兑换期与发行日 4 项事件");
  const ics = parser.generateCoinIcs([merged], { province: "北京市" });
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /DTSTART;VALUE=DATE:20261229/);
  assert.match(ics, /DTEND;VALUE=DATE:20270103/, "全天事件 DTEND 应为结束日次日");
  assert.match(ics, /北京市承办银行：中国工商银行、中国建设银行/);
  assert.match(ics, /TRIGGER:-P1D/);

  console.log("全部纪念币解析与 PDF 提取单元测试通过！");
}

runUnitTests().catch(err => {
  console.error("单元测试失败：", err);
  process.exit(1);
});
