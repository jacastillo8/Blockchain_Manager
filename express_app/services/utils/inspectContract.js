const vm = require('vm');
const path = require('path');

// Entry points called by Fabric itself
const RESERVED = ['Init', 'Invoke'];

// Text scan for "async name(...)" methods. The contract is never executed, so
// methods declared in unusual ways (e.g., assigned dynamically) are not found.
function findMethods(source) {
    const code = source.replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, '');
    const names = [...code.matchAll(/^[ \t]*async[ \t]+([A-Za-z_$][\w$]*)[ \t]*\(/gm)].map(match => match[1]);
    return [...new Set(names)].filter(name => !RESERVED.includes(name));
}

// Compiles without running. Returns a message, or null when the syntax is valid
function syntaxError(name, source) {
    try {
        new vm.Script(`(function (exports, require, module, __filename, __dirname) {${source.replace(/^#!/, '//')}\n})`, { filename: name });
        return null;
    } catch (err) {
        const line = String(err.stack).match(/:(\d+)\r?\n/);
        return `${name}${line ? `, line ${line[1]}` : ''}: ${err.message}`;
    }
}

// files: [{ name, source }]. Errors mean the contract cannot work; warnings are worth a look
function inspectContract(files) {
    const report = { methods: [], errors: [], warnings: [] };
    const scripts = files.filter(f => path.extname(f.name) === '.js');
    const manifests = files.filter(f => path.extname(f.name) === '.json');
    let manifest = {};

    if (scripts.length === 0) report.errors.push('No .js file was selected');
    if (manifests.length > 1) report.errors.push('Select only one .json file: each one is stored as package.json');
    if (manifests.length === 0) report.warnings.push('No package.json was selected. Fabric needs one to install and start the contract');
    if (manifests.length === 1) {
        try {
            manifest = JSON.parse(manifests[0].source) || {};
            const start = manifest.scripts && manifest.scripts.start;
            if (!start) report.warnings.push('package.json has no "start" script, which Fabric uses to launch the contract');
        } catch (err) {
            report.errors.push(`${manifests[0].name} is not valid JSON: ${err.message}`);
        }
    }

    for (const { name, source } of scripts) {
        // ES modules cannot be compiled as scripts, so their syntax is not checked
        const error = manifest.type === 'module' ? null : syntaxError(name, source);
        if (error) report.errors.push(error);
        report.methods.push(...findMethods(source));
    }
    report.methods = [...new Set(report.methods)];
    if (scripts.length > 0 && report.methods.length === 0) report.warnings.push('No functions were found. Check that this is the right file');
    return report;
}

module.exports = { findMethods, inspectContract };
