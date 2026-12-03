// Public shop files are embedded by the build. Photos are served by the shop's GitHub Pages catalogue.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/account') return serveAccount(request, env, productIds, kitSizes);
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, {status:405});
    let path;
    try { path = decodeURIComponent(url.pathname); } catch { return new Response(null, {status:400}); }
    if (path === '/') path = '/index.html';
    if (path === '/downloads' || path === '/downloads/') path = '/downloads/index.html';
    if (path === '/downloads/JR-Kits-Storefront.zip' || path === '/downloads/JR-Kits-Storefront.zip/') {
      path = '/downloads/index.html';
    }
    if (publicImages.has(path)) {
      const location = 'https://jrkits.github.io/store' + path.split('/').map(encodeURIComponent).join('/');
      return new Response(null, {status:302, headers:{Location:location, 'Referrer-Policy':'no-referrer'}});
    }
    const file = publicFiles[path];
    if (!file) return new Response('Page not found', {status:404});
    const [mime, content, binary] = file;
    const headers = {'Content-Type':mime, 'Cache-Control':'no-cache',
      'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer'};
    if (request.method === 'HEAD') return new Response(null, {headers});
    const body = binary ? Uint8Array.from(atob(content), char => char.charCodeAt(0)) : content;
    return new Response(body, {headers});
  },
};
