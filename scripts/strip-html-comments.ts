/**
 * Ship-time strip of developer `<!-- … -->` comments from a deployed `public/*.html` (called by
 * `minify-public.ts`); the repo copy keeps them.
 *
 * A plain regex is safe only while no `<script>`/`<style>` body can hold comment-like text, so a page
 * with an inline script body or a `<style>` block THROWS (CSP `script-src 'self'; style-src 'self'`
 * already makes either dead in prod). A comment alone on its line takes the line with it.
 */
const BODY = String.raw`<!--(?:(?!-->)[\s\S])*-->`;
const OWN_LINE = new RegExp(String.raw`^[ \t]*${BODY}[ \t]*\r?\n`, "gm");
const COMMENT = new RegExp(BODY, "g");

export function stripHtmlComments(html: string, rel: string): string {
  if (/<script\b[^>]*>(?!\s*<\/script>)/i.test(html) || /<style[\s>]/i.test(html)) {
    throw new Error(`${rel} has an inline <script> body or <style> block — refusing a regex comment strip`);
  }
  return html.replace(OWN_LINE, "").replace(COMMENT, "");
}
