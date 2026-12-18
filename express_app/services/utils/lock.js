const tails = new Map();

// Runs tasks that share a key one after another, in the order they arrive
function withLock(key, task) {
    const result = (tails.get(key) || Promise.resolve()).then(task);
    const tail = result.catch(() => {});
    tails.set(key, tail);
    tail.then(() => {
        if (tails.get(key) === tail) tails.delete(key);
    });
    return result;
}

module.exports = { withLock };
