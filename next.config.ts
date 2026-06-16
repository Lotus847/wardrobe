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
  webpack: (config, { isServer }) => {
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

    // The upload page ('use client') imports the uploadItem server action, so Next
    // walks that 'use server' file's module graph to register a CLIENT action
    // reference. That graph reaches the Node-only local-vision stack — native .node
    // addons (onnxruntime-node, sharp) that webpack cannot resolve for a browser
    // target — and `next dev` fails the route with "Module not found: Can't resolve
    // '@huggingface/transformers'". The client NEVER executes the action body (the
    // call is proxied to the server), so resolve these to empty modules in the
    // client compile only. The server build is untouched (serverExternalPackages
    // externalizes them and loads the real native modules at runtime). `next build`
    // already tolerated this by stripping the action body from the client bundle.
    if (!isServer) {
      config.resolve.alias = {
        ...(config.resolve.alias ?? {}),
        '@huggingface/transformers': false,
        'onnxruntime-node': false,
        sharp: false,
      };
    }
    return config;
  },
};
export default nextConfig;
