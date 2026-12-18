import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@phosphor-icons/react"],
  serverExternalPackages: ["espeak-ng"],
  outputFileTracingIncludes: {
    "/api/narration": ["./node_modules/espeak-ng/dist/espeak-ng.wasm"],
  },
};

export default nextConfig;
