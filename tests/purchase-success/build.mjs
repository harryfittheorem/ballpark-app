import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
// The mockup sandbox already ships esbuild; the app itself bundles with Metro.
const require = createRequire(path.join(root, 'artifacts/mockup-sandbox/package.json'));
const esbuild = require('esbuild');

const mock = (file) => path.join(here, 'mocks', file);
const replaced = {
  '@stripe/stripe-react-native': mock('stripe.tsx'),
  '@/lib/supabase': mock('app.ts'),
  '@/hooks/useAuth': mock('app.ts'),
  '@/hooks/useFamily': mock('app.ts'),
  '@/hooks/useProducts': mock('app.ts'),
  '@/hooks/useOrders': mock('app.ts'),
  '@/hooks/useRedeemReward': mock('app.ts'),
  '@/api/auth': mock('app.ts'),
  'expo-linking': mock('app.ts'),
  'expo-clipboard': mock('app.ts'),
  'react-native-view-shot': mock('app.ts'),
  '@/owner/live': mock('live.ts'),
};

export async function buildHarness() {
  const result = await esbuild.build({
    entryPoints: [path.join(here, 'entry.tsx')],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    tsconfig: path.join(root, 'tsconfig.json'),
    nodePaths: [path.join(root, 'node_modules')],
    resolveExtensions: ['.web.tsx', '.web.ts', '.web.js', '.tsx', '.ts', '.jsx', '.js', '.json'],
    loader: { '.js': 'jsx', '.png': 'dataurl', '.ttf': 'dataurl' },
    define: {
      __DEV__: 'false',
      global: 'window',
      'process.env.NODE_ENV': '"production"',
      'process.env.EXPO_OS': '"web"',
      'process.env.EXPO_PUBLIC_PORTAL_URL': '"http://portal.test"',
      'process.env.EXPO_PUBLIC_SUPABASE_URL': '"http://supabase.test"',
      'process.env.EXPO_PUBLIC_OWNER_V2_QA': '""',
    },
    banner: { js: 'var process = { env: {} };' },
    logLevel: 'error',
    plugins: [{
      name: 'harness-mocks',
      setup(build) {
        build.onResolve({ filter: /.*/ }, (args) => {
          if (args.path === 'react-native') return { path: require.resolve(path.join(root, 'node_modules/react-native-web/dist/cjs/index.js')) };
          // The workspace imports its loaders by relative path.
          if (args.path === './live' && args.importer.endsWith('workspace.tsx')) return { path: mock('live.ts') };
          // Only the booking screen gets the in-memory calendar.
          if (/^@\/api\/(bookings|ownerCalendars)$/.test(args.path) && args.importer.endsWith('BookSessionSheet.tsx')) {
            return { path: mock('bookings.ts') };
          }
          return replaced[args.path] ? { path: replaced[args.path] } : undefined;
        });
      },
    }],
  });
  return result.outputFiles[0].text;
}
