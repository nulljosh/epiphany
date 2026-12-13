// Cloudflare Workers send no User-Agent of their own, and Wikipedia answers 403 to a request without one.
export const UA = 'Epiphany/1.0 (https://epiphany.jaybulb.com)';
