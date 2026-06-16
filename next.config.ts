import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // pg + sharp are native; @huggingface/transformers + onnxruntime-node are the
  // large/native local-vision stack. All are externalized so `next build` and the
  // server runtime load them as Node externals instead of trying to bundle the
  // native .node addons / multi-MB model runtime into the server chunks.
  serverExternalPackages: ['pg', 'sharp', '@huggingface/transformers', 'onnxruntime-node'],
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: '*.public.blob.vercel-storage.com' },
    ],
  },
  webpack: (config) => {
    // The @wardrobe/core and @wardrobe/db workspace packages are TS source
    // resolved via tsconfig `paths` (no build step). Their internal ESM
    // specifiers use the `.js` extension (e.g. './cohesion/color.js',
    // '@wardrobe/db/pool.js'), correct for NodeNext but webpack must map a `.js`
    // request back onto the `.ts` source. This mirrors tsconfig's
    // `moduleResolution: bundler` behavior for the bundler.
    config.resolve = config.resolve ?? {};
    config.resolve.extensionAlias = {
      ...(config.resolve.extensionAlias ?? {}),
      '.js': ['.ts', '.tsx', '.js', '.jsx'],
      '.mjs': ['.mts', '.mjs'],
    };
    return config;
  },
};
export default nextConfig;
