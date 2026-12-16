// Path hosting under the apex: NEXT_PUBLIC_BASE_PATH (e.g. "/dash") set at BUILD
// time serves the app under that prefix so it lives at noesiis.com/dash behind
// Traefik PathPrefix(`/dash`). Unset in dev → root. (api/traefik use subdomains;
// the web UIs use apex paths.)
const basePath = process.env.NEXT_PUBLIC_BASE_PATH || undefined;

/** @type {import('next').NextConfig} */
const nextConfig = {
    reactStrictMode: true,
    output: 'standalone',
    ...(basePath ? { basePath } : {}),
    // Keep older Genesis map URLs working for bookmarks and installed Nous apps.
    async redirects() {
        return [
            // Old owner URLs go to the Mac handoff before the Portal auth layout runs.
            { source: '/portal/my-nous', destination: '/portal/download#my-nous', permanent: false },
            { source: '/portal/nous/register', destination: '/portal/download#my-nous', permanent: false },
            { source: '/portal/nous/spawn', destination: '/portal/download#my-nous', permanent: false },
            { source: '/worldmap', destination: '/world/genesis', permanent: false },
            { source: '/worldmap/orbital', destination: '/world/genesis', permanent: false },
            { source: '/map', destination: '/world/genesis', permanent: false },
            { source: '/genesis-core-map.html', destination: '/world/genesis', permanent: false },
            // The old static System Map is superseded by the live route /system-map.
            { source: '/system-map.html', destination: '/system-map', permanent: false },
        ];
    },
    // Grid API origin is controlled by NEXT_PUBLIC_GRID_ORIGIN (.env.example).
    // Baked at BUILD time by the Docker build-arg flow — see docker/Dockerfile.dashboard.
    // No other rewrites: the dashboard calls the Grid directly via CORS (Plan 01).
    webpack(config) {
        // @metamask/sdk pulls in React Native storage; stub it out on web.
        config.resolve.alias['@react-native-async-storage/async-storage'] = false;
        return config;
    },
};
export default nextConfig;
