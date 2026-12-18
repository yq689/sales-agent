'use strict';
// 27 列 Excel 生成（文档 §8）。使用 SpreadsheetML 2003 XML，Excel 原生可打开，零依赖。
const fs = require('node:fs');
const path = require('node:path');
const U = require('../lib/utils');

const HEADERS = [
  '生成日期','展会名称','展会国家/城市','展会时间','行业分类','展会官网','展商目录URL',
  '公司英文名','公司中文名','企业国家/地区','企业核验状态','企业官网','官网核验状态',
  '企业地址','企业简介','产品数量/主营类别','联系人姓名','联系人职位','岗位类别/相关度',
  '企业总机','直拨/联系人电话','电话类型','电话可信等级','电话核验状态','邮箱/联系页面',
  '来源链接','推荐等级与理由'
];

const VERIFY_CN = { verified: '已核实企业', site_verified: '官网已核实', phone_verify: '电话需核实', candidate: '仅候选', excluded: '已排除' };
const RECO_CN = { strong: '强推荐', attempt: '可尝试', weak: '不建议' };

function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// row 为 leadpool 返回的完整线索对象；exhibition 为当日展会
function toRow(lead, exhibition, genDate) {
  const phones = lead.phones || [];
  const mainPhone = phones.find(p => p.phone_type === '总机') || phones[0] || {};
  const directPhone = phones.find(p => p.phone_type !== '总机' && p.phone_type !== '传真') || {};
  const contact = (lead.contacts || [])[0] || {};
  const srcUrls = (lead.sources || []).map(s => s.source_url).filter(Boolean);
  const date = exhibition ? `${exhibition.start_date} ~ ${exhibition.end_date}` : '';
  return [
    genDate,
    exhibition ? exhibition.name : (lead.exhibition_name || ''),
    exhibition ? `${exhibition.country}·${exhibition.city}` : (lead.city || ''),
    date,
    lead.industry_label || '',
    exhibition ? exhibition.website : '',
    exhibition ? exhibition.exhibitor_url : '',
    lead.name_en || '',
    lead.name_cn || '',
    lead.country || '中国',
    VERIFY_CN[lead.verification_status] || lead.verification_status || '',
    lead.website || '',
    lead.website ? '已确认' : '待核实',
    lead.address || '',
    lead.description || '',
    lead.products_count || '官网未公开',
    contact.name || '',
    contact.title_raw || '',
    contact.role_relevance || '',
    mainPhone.phone || '未公开电话',
    directPhone.phone || '',
    mainPhone.phone_type || '未公开',
    mainPhone.source_level || '未公开',
    mainPhone.verification_status || '未公开',
    contact.email || (lead.website ? lead.website + '/contact' : ''),
    srcUrls.join(' | '),
    (RECO_CN[lead.recommendation] || lead.recommendation) + '：' + (lead.recommendation_reason || '')
  ];
}

function generate(rows, exhibition, outPath) {
  const genDate = U.todayStr();
  const body = rows.map((lead, i) => {
    const cells = toRow(lead, exhibition, genDate).map(v => `<Cell><Data ss:Type="String">${esc(v)}</Data></Cell>`).join('');
    return `<Row ss:AutoFitHeight="0">${cells}</Row>`;
  }).join('\n');
  const heads = HEADERS.map(h => `<Cell ss:StyleID="sHead"><Data ss:Type="String">${esc(h)}</Data></Cell>`).join('');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Styles>
<Style ss:ID="sHead"><Font ss:Bold="1"/><Interior ss:Color="#DCE6F1" ss:Pattern="Solid"/></Style>
</Styles>
<Worksheet ss:Name="海外展会客源">
<Table>
<Row ss:AutoFitHeight="0">${heads}</Row>
${body}
</Table>
</Worksheet>
</Workbook>`;
  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, '\ufeff' + xml, 'utf8');
  }
  return xml;
}

module.exports = { HEADERS, toRow, generate };
