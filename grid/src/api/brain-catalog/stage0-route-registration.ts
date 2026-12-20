/** Stage 0 inventory gate. Observations come from Fastify's root onRoute hook, not source scanning. */
import type { onRouteHookHandler } from 'fastify';
import { ROUTE_DID_POLICY, ROUTE_DID_POLICY_VALUES, type RouteDIDPolicy } from '../policy.js';
import { ROUTE_CLASS, type RouteClass } from '../route-class.js';

export interface RegisteredRoute {
    method: string;
    url: string;
    handler: unknown;
    generatedHead: boolean;
    constrained: boolean;
}

export function observeRegistrations(rows: RegisteredRoute[]): onRouteHookHandler {
    return options => {
        for (const method of [options.method].flat()) {
            const row = {
                method, url: options.url, handler: options.handler,
                // Fastify v5 synthesizes HEAD by using the GET handler and appending this
                // onSend hook. Fail closed on an explicit HEAD or a framework change.
                generatedHead: method === 'HEAD' && [options.onSend].flat().some(h => h?.name === 'headRouteOnSendHandler'),
                constrained: Object.keys(options.constraints ?? {}).length > 0,
            };
            rows.push(row);
            // For a plugin's root route Fastify emits onRoute once, then also mounts
            // the trailing-slash alias unless prefixTrailingSlash says otherwise.
            // The caller verifies each expanded identity with hasRoute after ready().
            if (method !== 'HEAD' && options.routePath === '' && options.prefix &&
                options.prefixTrailingSlash !== 'no-slash') {
                rows.push({ ...row, url: `${options.url}/` });
            }
        }
    };
}

const DISABLED_ADMIN_METHODS = new Set(['GET', 'HEAD', 'TRACE', 'DELETE', 'OPTIONS', 'PATCH', 'PUT', 'POST']);
const identity = (route: RegisteredRoute) => `${route.method} ${route.url}`;

export function registeredRouteViolations(
    routes: readonly RegisteredRoute[], adminEnabled: boolean,
    classes: Readonly<Record<string, RouteClass>> = ROUTE_CLASS,
    policies: Readonly<Record<string, RouteDIDPolicy>> = ROUTE_DID_POLICY,
): string[] {
    const violations: string[] = [];
    const reviewed = (key: string): boolean => Object.hasOwn(classes, key) &&
        ['inside', 'outside'].includes(classes[key]!) && Object.hasOwn(policies, key) &&
        ROUTE_DID_POLICY_VALUES.includes(policies[key]!);
    for (const route of routes) {
        const key = identity(route);
        if (route.constrained) {
            violations.push(`${key}: unreviewed route constraints`);
        } else if (key === 'OPTIONS *' || (!adminEnabled && route.url === '/api/v1/admin/*' && DISABLED_ADMIN_METHODS.has(route.method))) {
            // Exact reviewed framework CORS preflight and disabled admin wildcard, respectively.
            // Neither is an executable Stage 0 action. No broad OPTIONS or wildcard exemption.
            if (Object.hasOwn(classes, key) || Object.hasOwn(policies, key)) violations.push(`${key}: infrastructure policy changed`);
        } else if (route.method === 'HEAD') {
            const get = routes.find(row => row.method === 'GET' && row.url === route.url && row.handler === route.handler && !row.constrained);
            if (!route.generatedHead || !get || !reviewed(`GET ${route.url}`) || Object.hasOwn(classes, key) || Object.hasOwn(policies, key)) {
                violations.push(`${key}: unreviewed HEAD registration or policy override`);
            }
        } else if (!reviewed(key)) {
            violations.push(`${key}: missing explicit reviewed route class or DID policy`);
        }
    }
    return violations;
}
