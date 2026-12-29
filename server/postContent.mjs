import { rehype } from 'rehype';
import rehypeSanitize from 'rehype-sanitize';

const imageDirectory = '/asso/post_image/';
const imageName = /^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.(?:jpe?g|png|gif|webp)$/i;

function filterPostUrls(node) {
  if (!node.children) return;
  node.children = node.children.filter(child => {
    if (child.type !== 'element') return true;
    if (child.tagName === 'img') {
      const { src } = child.properties;
      return typeof src === 'string' && src.startsWith(imageDirectory) &&
        imageName.test(src.slice(imageDirectory.length));
    }
    if (child.tagName === 'a' && !/^https?:\/\//i.test(child.properties.href ?? '')) {
      delete child.properties.href;
    }
    filterPostUrls(child);
    return true;
  });
}

const processor = rehype()
  .data('settings', { fragment: true })
  .use(rehypeSanitize, {
    tagNames: [
      'p', 'div', 'span', 'br', 'hr', 'h2', 'h3', 'h4', 'b', 'strong', 'i', 'em', 'u', 's',
      'blockquote', 'pre', 'code', 'ul', 'ol', 'li', 'a', 'img',
    ],
    attributes: { a: ['href', 'title'], img: ['src', 'alt', 'title', ['className', 'image_post']] },
    protocols: { href: ['http', 'https'] },
    strip: ['script', 'style', 'iframe', 'textarea', 'xmp', 'svg', 'math', 'template', 'object'],
  })
  .use(() => filterPostUrls);

export function sanitizePostText(text) {
  return String(processor.processSync(typeof text === 'string' ? text : ''));
}
