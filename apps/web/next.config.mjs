/** @type {import('next').NextConfig} */
const api = process.env.API_URL ?? "http://localhost:4000";

export default {
  reactStrictMode: true,
  poweredByHeader: false,
  // Same-origin API: cookies stay first-party and SameSite=Lax just works.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${api}/api/:path*` }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
};
