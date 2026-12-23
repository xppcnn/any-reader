import { upgradeKnownHttpsImage } from '../../shared/clips';
import { PermanentClipError } from './policy';

const WECHAT_BLOCK_SIGNALS = [
  '环境异常',
  '完成验证后即可继续访问',
  'wappoc_appmsgcaptcha',
  '该内容已被发布者删除',
  '此内容因违规无法查看',
  '此内容发送失败无法查看',
  '该公众号已迁移',
  '由用户投诉并经平台审核',
];

export interface WechatPreprocessResult {
  title: string;
  author: string;
  prefixMarkdown: string;
}

export function isWechatArticleHost(hostname: string): boolean {
  return hostname.toLowerCase() === 'mp.weixin.qq.com';
}

/**
 * Drops inline scripts before DOM parsing. WeChat article pages embed ~4 MB of
 * framework JS regardless of article length, which otherwise blows the HTML
 * size cap and wastes parse CPU on content that is removed right after parse.
 */
export function stripWechatScriptMarkup(html: string): string {
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '').replace(/<script\b[^>]*\/\s*>/gi, '');
}

export function preprocessWechatDocument(document: Document, _rawHtml: string): WechatPreprocessResult {
  document.querySelectorAll('script,style,noscript,template').forEach((node) => node.remove());

  const content = document.querySelector<HTMLElement>('#js_content');
  const hasRealContent = Boolean(content && (content.textContent ?? '').trim().length >= 80);

  if (!hasRealContent) {
    const titleText = document.title?.trim() ?? '';
    const bodyText = document.body?.textContent ?? '';
    const sample = `${titleText}\n${bodyText.slice(0, 1500)}`;
    for (const signal of WECHAT_BLOCK_SIGNALS) {
      if (sample.includes(signal)) {
        throw new PermanentClipError('微信公众号页面需要验证或已删除，已保留原始链接，可手动补录正文');
      }
    }
  }

  const titleText = document.title?.trim() ?? '';
  const activityTitle = document.querySelector('#activity-name')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() ?? '';
  const title = activityTitle || ogTitle || titleText;

  const accountName = document.querySelector('#js_name')?.textContent?.replace(/\s+/g, ' ').trim()
    || document.querySelector('meta[name="author"]')?.getAttribute('content')?.trim()
    || '';

  if (content && document.body) {
    content.removeAttribute('style');
    content.querySelectorAll<HTMLElement>('[style]').forEach((el) => {
      const style = el.getAttribute('style') ?? '';
      if (/visibility\s*:\s*hidden|opacity\s*:\s*0\b/i.test(style)) {
        el.removeAttribute('style');
      }
    });
    content.querySelectorAll('img').forEach((img) => {
      const rawSrc = img.getAttribute('data-src') || img.getAttribute('src') || '';
      if (rawSrc) {
        img.setAttribute('src', upgradeKnownHttpsImage(rawSrc.trim()));
      }
    });
    document.body.replaceChildren(content);
  }

  const prefixMarkdown = accountName ? `> 公众号：${accountName}\n\n` : '';
  return { title, author: accountName, prefixMarkdown };
}
