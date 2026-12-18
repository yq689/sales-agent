'use strict';
// 邮件服务（文档 §12）。默认不真实外发（未配置 SMTP），写 HTML 预览文件并明确标记 mail_status=preview_only。
// 绝不伪造发件人、不把未核实电话说成确认电话。真实发送需配置 SMTP 环境变量。
const fs = require('node:fs');
const path = require('node:path');
const U = require('../lib/utils');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'logs', 'mail');

function buildHtml(batch, stats, leads) {
  const phoneCovered = leads.filter(l => (l.phones || []).length > 0).length;
  const rows = leads.slice(0, 20).map(l => `<tr>
    <td>${U.esc ? U.esc(l.name_cn) : l.name_cn}</td>
    <td>${l.industry_label || ''}</td>
    <td>${(l.phones || [])[0] ? l.phones[0].phone : '未公开电话'}</td>
    <td>${l.recommendation === 'strong' ? '强推荐' : l.recommendation === 'attempt' ? '可尝试' : '不建议'}（${l.score}分）</td>
  </tr>`).join('');
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>海外展会客源日报</title>
<style>body{font-family:'Microsoft YaHei',sans-serif;color:#1f2a37;max-width:900px;margin:32px auto;padding:0 20px}
h1{color:#1a5fb4}table{border-collapse:collapse;width:100%;font-size:13px}th,td{border:1px solid #d6dee8;padding:7px 10px;text-align:left}
th{background:#eef3fa}.meta{background:#f7f9fc;padding:14px 18px;border-radius:6px}.warn{color:#b45309;font-size:12px}</style></head><body>
<h1>华顺商旅 · 海外展会客源日报</h1>
<div class="meta">
<p><b>生成日期：</b>${batch.batch_date}　<b>批次：</b>#${batch.id}　<b>状态：</b>${batch.stage}</p>
<p><b>当日展会：</b>${batch.exhibition_name || '未选定'}</p>
<p><b>候选企业：</b>${batch.candidate_count}　<b>已核实：</b>${batch.verified_count}　<b>强推荐：</b>${batch.strong_count}　<b>可尝试：</b>${batch.attempt_count}</p>
<p><b>电话覆盖：</b>${phoneCovered}/${leads.length}（${leads.length ? (phoneCovered / leads.length * 100).toFixed(1) : '0'}%）</p>
<p class="warn">说明：所有电话均来自企业官网等公开渠道并保留来源URL，未公开的一律标注「未公开电话」，绝不编造。正式营销使用前请确认接收对象与退订方式。</p>
</div>
<h3>今日重点线索（Top 20）</h3>
<table><thead><tr><th>企业</th><th>行业</th><th>电话</th><th>推荐</th></tr></thead><tbody>${rows}</tbody></table>
<p>Excel 附件：${batch.excel_path || '未生成'}</p>
<p>共享线索池入口：销售工作台 →「共享线索池」</p>
</body></html>`;
}

function send(batch, stats, leads) {
  fs.mkdirSync(OUT, { recursive: true });
  const html = buildHtml(batch, stats, leads);
  const file = path.join(OUT, `daily-${batch.batch_date}.html`);
  fs.writeFileSync(file, html, 'utf8');

  const smtp = process.env.SMTP_HOST;
  if (smtp && process.env.SMTP_TO) {
    // 真实发送需引入 nodemailer（用户环境未安装），此处明确返回 not_configured 而非假装成功
    return { status: 'not_configured', reason: '已生成邮件预览文件，但未安装真实SMTP客户端（nodemailer）。配置后可开启外发。', previewFile: file };
  }
  return { status: 'preview_only', reason: '未配置 SMTP，邮件未外发；已生成预览文件供审核。', previewFile: file };
}

module.exports = { send, buildHtml };
