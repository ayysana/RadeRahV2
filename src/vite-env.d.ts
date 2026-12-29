/// <reference types="vite/client" />

/* فایل‌های Markdown به‌صورت رشتهٔ خام در باندل ساخته می‌شوند (Vite ?raw) */
declare module "*.md?raw" {
  const content: string;
  export default content;
}
