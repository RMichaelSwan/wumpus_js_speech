const ROOT = new URL('../', import.meta.url);

export async function resolve(specifier, context, nextResolve) {
    if (specifier === 'three') {
        return {
            shortCircuit: true,
            url: new URL('vendor/three/three.module.js', ROOT).href
        };
    }
    if (specifier.startsWith('three/addons/')) {
        const subPath = specifier.slice('three/addons/'.length);
        return {
            shortCircuit: true,
            url: new URL(`vendor/three/addons/${subPath}`, ROOT).href
        };
    }
    return nextResolve(specifier, context);
}
