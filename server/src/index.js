// Symbols of every script in the workspace. No LSP dependency.
'use strict';

class ScriptIndex {
    constructor() {
        /** file key -> {uri, definitions, triggerUses} */
        this.files = new Map();
        /** upper-case name -> definitions with their uri */
        this.names = new Map();
        /** upper-case trigger name -> number of files that mention it */
        this.triggerUses = new Map();
    }

    /** Replaces what is known about one file. "parsed" is the result of parse(). */
    set(key, uri, parsed) {
        this.remove(key);
        // A substring keeps its whole file alive in V8, so store copies of the names.
        const definitions = parsed.definitions.map(d => ({ ...d, name: Buffer.from(d.name).toString(), uri }));
        this.files.set(key, { uri, definitions, triggerUses: parsed.triggerUses });
        for (const definition of definitions) {
            const upper = definition.name.toUpperCase();
            const list = this.names.get(upper);
            if (list) list.push(definition);
            else this.names.set(upper, [definition]);
        }
        for (const name of parsed.triggerUses) this.triggerUses.set(name, (this.triggerUses.get(name) ?? 0) + 1);
    }

    remove(key) {
        const file = this.files.get(key);
        if (!file) return;
        this.files.delete(key);
        for (const definition of file.definitions) {
            const upper = definition.name.toUpperCase();
            const list = this.names.get(upper)?.filter(d => d !== definition);
            if (list?.length) this.names.set(upper, list);
            else this.names.delete(upper);
        }
        for (const name of file.triggerUses) {
            const count = this.triggerUses.get(name) - 1;
            if (count > 0) this.triggerUses.set(name, count);
            else this.triggerUses.delete(name);
        }
    }

    find(name) {
        return this.names.get(name.toUpperCase()) ?? [];
    }

    isTriggerUsed(name) {
        return this.triggerUses.has(name.toUpperCase());
    }

    /** One definition per name that contains "text" (upper case). */
    *search(text) {
        for (const [upper, list] of this.names) {
            if (upper.includes(text)) yield list[0];
        }
    }
}

module.exports = { ScriptIndex };
