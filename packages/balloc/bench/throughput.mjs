
import Balloc from "balloc";
import { encode, decode } from "cbor-x";

/**
 * Capacidade inicial padrão da árvore.
 * O valor efetivo é ajustado para a próxima potência de dois.
 * @type {number}
 */
const INITIAL_CAPACITY = 16;

/**
 * Implementa uma árvore AVL com chaves inteiras sem sinal de 32 bits.
 *
 * A estrutura utiliza armazenamento contíguo gerenciado por Balloc,
 * índices inteiros para representar os nós e fatores de balanceamento
 * compactados em campos de 2 bits.
 *
 * Os valores associados às chaves são armazenados separadamente em
 * um objeto sem protótipo, enquanto a topologia da árvore é mantida
 * nos vetores de índices.
 *
 * Os índices dos nós são baseados em 1. O índice 0 representa
 * a ausência de nó (referência nula).
 *
 * @class AVLTree
 */
export class AVLTree {
    static #token = Symbol("AVLTree");

    /**
     * Cria uma nova árvore AVL ou reconstrói uma árvore serializada.
     *
     * @param {number|symbol} [capacity=16]
     * @param {Uint8Array} [data]
     */
    constructor(capacity = INITIAL_CAPACITY, data) {
        this._insertHeightChanged = false;
        this._deleteRemoved = false;
        this._deleteHeightChanged = false;
        this._minimumIndex = 0;
        this.arrangement = 0;

        if (capacity === AVLTree.#token) {
            try {
                const pack = decode(data);

                if (pack.format !== "AVLTree") {
                    throw new TypeError(`Não é possivel ler a estrutura. Esperada AVLTree, recebida v${pack.format ?? "null"}.`);
                }

                if (pack.version !== 1) {
                    throw new RangeError(`Versão de dump inválido. Esperada v1, recebida v${pack.version ?? "null"}.`);
                }

                this.root = pack.root;
                this.nextIndex = pack.nextIndex;
                this.freeHead = pack.freeHead;
                this.size = pack.size;
                this.capacity = pack.capacity;

                this.memory = new Balloc();

                this.keys = this.memory.load(pack.data.keys);
                this.left = this.memory.load(pack.data.left);
                this.right = this.memory.load(pack.data.right);
                this.balance = this.memory.load(pack.data.balance);
                this.height = this.memory.load(pack.data.height);

                this.value = pack.data.value;
            } catch (e) {
                throw new AVLTreeDeserializationError(
                    "Não foi possível desserializar o pacote de dados. Mais detalhes em cause...",
                    { cause: e }
                );
            }
        } else {
            if (!Number.isSafeInteger(capacity) || capacity < 2 || capacity > 0x10000000) {
                throw new RangeError("capacity must be an integer in [2, 0x10000000]");
            }

            this.capacity = 2 ** Math.ceil(Math.log2(capacity));

            this.memory = new Balloc();

            this.keys = this.memory.alloc(this.capacity * 4, "32u");
            this.left = this.memory.alloc(this.capacity * 4, "32u");
            this.right = this.memory.alloc(this.capacity * 4, "32u");
            this.balance = this.memory.alloc(Math.max(2, Math.ceil(this.capacity / 4)), "8u");
            this.height = this.memory.alloc(this.capacity, "8u");

            this.value = Object.create(null);

            this.memory.fill(this.keys, 0, 0, this.capacity);
            this.memory.fill(this.left, 0, 0, this.capacity);
            this.memory.fill(this.right, 0, 0, this.capacity);
            this.memory.fill(this.balance, 0x55, 0, Math.ceil(this.capacity / 4));
            this.memory.fill(this.height, 0, 0, this.capacity);

            this.root = 0;
            this.nextIndex = 1;
            this.freeHead = 0;
            this.size = 0;
        }
    }

    /**
     * Serializa o estado completo da árvore em CBOR.
     *
     * @returns {Uint8Array}
     */
    dump() {
        return encode({
            format: "AVLTree",
            version: 1,
            root: this.root,
            nextIndex: this.nextIndex,
            freeHead: this.freeHead,
            size: this.size,
            capacity: this.capacity,
            data: {
                keys: this.memory.dump(this.keys),
                left: this.memory.dump(this.left),
                right: this.memory.dump(this.right),
                balance: this.memory.dump(this.balance),
                height: this.memory.dump(this.height),
                value: this.value
            }
        });
    }

    /**
     * Reconstrói uma árvore AVL a partir de um pacote CBOR.
     *
     * @param {Uint8Array} data
     * @returns {AVLTree}
     */
    static load(data) {
        return new AVLTree(AVLTree.#token, data);
    }

    /**
     * Realoca um vetor de 32 bits e inicializa a região adicionada.
     *
     * @param {number} arena
     * @param {number} oldLength
     * @param {number} newLength
     */
    growArena32(arena, oldLength, newLength) {
        this.memory.realloc(arena, newLength);
        this.memory.fill(arena, 0, oldLength, newLength);
    }

    /**
     * Realoca um vetor de 8 bits e inicializa a região adicionada.
     *
     * @param {number} arena
     * @param {number} oldLength
     * @param {number} newLength
     */
    growArena8(arena, oldLength, newLength) {
        this.memory.realloc(arena, newLength);
        this.memory.fill(arena, 0, oldLength, newLength);
    }

    /**
     * Verifica se a capacidade atual permite uma nova alocação.
     */
    ensureCapacity(additional = 1) {
        if (!Number.isSafeInteger(additional) || additional < 0) throw new RangeError("additional must be a non-negative safe integer");
        const required = this.nextIndex + additional;
        if (required <= this.capacity) return;

        let newCapacity = this.capacity;
        while (newCapacity < required) {
            if (newCapacity >= 0x10000000) throw new RangeError("AVLTree capacity limit reached");
            newCapacity *= 2;
        }

        const oldCapacity = this.capacity;
        this.growArena32(this.keys, oldCapacity, newCapacity);
        this.growArena32(this.left, oldCapacity, newCapacity);
        this.growArena32(this.right, oldCapacity, newCapacity);
        this.growArena8(this.balance, Math.ceil(oldCapacity / 4), Math.ceil(newCapacity / 4));
        this.growArena8(this.height, oldCapacity, newCapacity);
        this.capacity = newCapacity;
    }

    /**
     * Recupera visualizações temporárias dos vetores internos.
     *
     * @template T
     * @param {Function} callback
     * @returns {T}
     */
    withViews(callback) {
        return this.memory.withView(
            this.keys,
            this.left,
            this.right,
            this.balance,
            this.height,
            callback
        );
    }

    /**
     * Recupera o fator de balanceamento compactado de um nó.
     *
     * @param {Uint8Array} balance
     * @param {number} index
     * @returns {number}
     */
    getBalance(balance, index) {
        const byteIndex = index >>> 2;
        const shift = (index & 3) << 1;

        return ((balance[byteIndex] >>> shift) & 3) - 1;
    }

    /**
     * Atualiza o fator de balanceamento compactado de um nó.
     *
     * @param {Uint8Array} balance
     * @param {number} index
     * @param {-1|0|1} value
     */
    setBalance(balance, index, value) {
        const byteIndex = index >>> 2;
        const shift = (index & 3) << 1;
        const mask = 3 << shift;

        balance[byteIndex] = (balance[byteIndex] & ~mask) | ((value + 1) << shift);
    }

    /**
     * Calcula o fator de balanceamento de um nó.
     *
     * @param {number} index
     * @param {Uint32Array} left
     * @param {Uint32Array} right
     * @param {Uint8Array} height
     * @returns {number}
     */
    balanceFactor(index, left, right, height) {
        if (index === 0) return 0;

        const leftHeight = left[index] === 0 ? 0 : height[left[index]];
        const rightHeight = right[index] === 0 ? 0 : height[right[index]];

        return rightHeight - leftHeight;
    }

    /**
     * Atualiza a altura e o fator de balanceamento de um nó.
     *
     * @param {number} index
     * @param {Uint32Array} left
     * @param {Uint32Array} right
     * @param {Uint8Array} balance
     * @param {Uint8Array} height
     * @returns {number}
     */
    update(index, left, right, balance, height) {
        const leftHeight = left[index] === 0 ? 0 : height[left[index]];
        const rightHeight = right[index] === 0 ? 0 : height[right[index]];
        const factor = rightHeight - leftHeight;

        height[index] = 1 + Math.max(leftHeight, rightHeight);

        if (factor >= -1 && factor <= 1) this.setBalance(balance, index, factor);

        return factor;
    }

    /**
     * Executa uma rotação simples à esquerda.
     */
    rotateLeft(index, left, right, balance, height) {
        const pivot = right[index];

        right[index] = left[pivot];
        left[pivot] = index;

        this.update(index, left, right, balance, height);
        this.update(pivot, left, right, balance, height);

        return pivot;
    }

    /**
     * Executa uma rotação simples à direita.
     */
    rotateRight(index, left, right, balance, height) {
        const pivot = left[index];

        left[index] = right[pivot];
        right[pivot] = index;

        this.update(index, left, right, balance, height);
        this.update(pivot, left, right, balance, height);

        return pivot;
    }

    /**
     * Restaura a propriedade AVL de uma subárvore.
     */
    rebalance(index, left, right, balance, height) {
        if (index === 0) return 0;

        const factor = this.update(index, left, right, balance, height);

        if (factor > 1) {
            if (this.balanceFactor(right[index], left, right, height) < 0) {
                right[index] = this.rotateRight(right[index], left, right, balance, height);
            }

            return this.rotateLeft(index, left, right, balance, height);
        }

        if (factor < -1) {
            if (this.balanceFactor(left[index], left, right, height) > 0) {
                left[index] = this.rotateLeft(left[index], left, right, balance, height);
            }

            return this.rotateRight(index, left, right, balance, height);
        }

        return index;
    }

    /**
     * Aloca e inicializa um novo nó.
     */
    allocateNode(key, value, keys, left, right, balance, height) {
        const index = this.freeHead !== 0 ? this.freeHead : this.nextIndex++;

        if (this.freeHead !== 0) this.freeHead = left[index];

        keys[index] = key;
        left[index] = 0;
        right[index] = 0;
        height[index] = 1;

        this.setBalance(balance, index, 0);

        this.value[key] = value;
        this.size++;

        return index;
    }

    /**
     * Libera um nó e o insere na lista de índices reutilizáveis.
     */
    releaseNode(index, left, right, balance, height) {
        left[index] = this.freeHead;
        right[index] = 0;
        height[index] = 0;

        this.setBalance(balance, index, 0);

        this.freeHead = index;
    }

    /**
     * Insere recursivamente uma chave em uma subárvore.
     */
    insertNode(root, key, value, keys, left, right, balance, height) {
        if (root === 0) {
            this._insertHeightChanged = true;
            return this.allocateNode(key, value, keys, left, right, balance, height);
        }

        const oldHeight = height[root];

        if (key < keys[root]) {
            left[root] = this.insertNode(left[root], key, value, keys, left, right, balance, height);
        } else if (key > keys[root]) {
            right[root] = this.insertNode(right[root], key, value, keys, left, right, balance, height);
        } else {
            this._insertHeightChanged = false;
            return root;
        }

        if (!this._insertHeightChanged) return root;

        const newRoot = this.rebalance(root, left, right, balance, height);

        this._insertHeightChanged = height[newRoot] !== oldHeight;

        return newRoot;
    }

    /**
     * Remove o menor elemento de uma subárvore.
     */
    removeMinimum(root, keys, left, right, balance, height) {
        const oldHeight = height[root];

        if (left[root] === 0) {
            const nextRoot = right[root];

            this._minimumIndex = root;

            this.releaseNode(root, left, right, balance, height);

            this._deleteHeightChanged = height[nextRoot] !== oldHeight;

            return nextRoot;
        }

        const nextLeft = this.removeMinimum(left[root], keys, left, right, balance, height);

        left[root] = nextLeft;

        if (!this._deleteHeightChanged) return root;

        const newRoot = this.rebalance(root, left, right, balance, height);

        this._deleteHeightChanged = height[newRoot] !== oldHeight;

        return newRoot;
    }

    /**
     * Remove recursivamente uma chave de uma subárvore.
     */
    removeNode(root, key, keys, left, right, balance, height) {
        if (root === 0) {
            this._deleteRemoved = false;
            this._deleteHeightChanged = false;
            return 0;
        }

        const oldHeight = height[root];

        if (key < keys[root]) {
            const nextLeft = this.removeNode(left[root], key, keys, left, right, balance, height);

            if (!this._deleteRemoved) return root;

            left[root] = nextLeft;
        } else if (key > keys[root]) {
            const nextRight = this.removeNode(right[root], key, keys, left, right, balance, height);

            if (!this._deleteRemoved) return root;

            right[root] = nextRight;
        } else {
            this.size--;
            delete this.value[key];

            this._deleteRemoved = true;

            if (left[root] === 0 || right[root] === 0) {
                const child = left[root] || right[root];

                this.releaseNode(root, left, right, balance, height);

                this._deleteHeightChanged = height[child] !== oldHeight;

                return child;
            }

            right[root] = this.removeMinimum(right[root], keys, left, right, balance, height);
            keys[root] = keys[this._minimumIndex];

            if (!this._deleteHeightChanged) return root;
        }

        if (!this._deleteHeightChanged) return root;

        const newRoot = this.rebalance(root, left, right, balance, height);

        this._deleteHeightChanged = height[newRoot] !== oldHeight;

        return newRoot;
    }

    /**
     * Insere uma chave e seu respectivo valor na árvore.
     *
     * @param {number} key
     * @param {*} value
     * @returns {boolean}
     */
    insert(key, value) {
        if (!Number.isInteger(key) || key < 0 || key > 0xFFFFFFFF) throw new RangeError("key must be an unsigned 32-bit integer");
        this.ensureCapacity();

        return this.withViews((keys, left, right, balance, height) => {
            const oldSize = this.size;
            this.root = this.insertNode(this.root, key, value, keys, left, right, balance, height);
            const inserted = this.size !== oldSize;
            if (inserted) this.arrangement++;
            return inserted;
        });
    }

    /**
     * Insere vários pares [key, value] usando um único empréstimo das views.
     * Retorna a quantidade de chaves novas; chaves duplicadas são ignoradas.
     *
     * @param {Array<[number, *]>} entries
     * @returns {number}
     */
    insertMany(entries) {
        if (!Array.isArray(entries)) throw new TypeError("entries must be an array");
        for (const entry of entries) {
            if (!Array.isArray(entry) || entry.length < 2) throw new TypeError("each entry must be a [key, value] pair");
            const key = entry[0];
            if (!Number.isInteger(key) || key < 0 || key > 0xFFFFFFFF) throw new RangeError("key must be an unsigned 32-bit integer");
        }
        this.ensureCapacity(entries.length);

        return this.withViews((keys, left, right, balance, height) => {
            let inserted = 0;
            for (const [key, value] of entries) {
                const oldSize = this.size;
                this.root = this.insertNode(this.root, key, value, keys, left, right, balance, height);
                if (this.size !== oldSize) {
                    inserted++;
                    this.arrangement++;
                }
            }
            return inserted;
        });
    }

    /**
     * Verifica se uma chave está presente no índice auxiliar de valores.
     * Esta operação não percorre a árvore AVL.
     */
    has(key) {
        return Object.hasOwn(this.value, key);
    }

    /**
     * Verifica a presença de uma chave percorrendo os nós da AVL.
     */
    hasTree(key) {
        return this.withViews((keys, left, right) => {
            let current = this.root;
            while (current !== 0) {
                if (key === keys[current]) return true;
                current = key < keys[current] ? left[current] : right[current];
            }
            return false;
        });
    }

    /**
     * Recupera o valor associado a uma chave.
     */
    get(key) {
        return this.value[key];
    }

    /**
     * Remove uma chave da árvore.
     */
    delete(key) {
        return this.withViews((keys, left, right, balance, height) => {
            this.root = this.removeNode(this.root, key, keys, left, right, balance, height);
            if (this._deleteRemoved) this.arrangement++;
            return this._deleteRemoved;
        });
    }

    /**
     * Remove várias chaves usando um único empréstimo das views.
     * Retorna a quantidade de chaves efetivamente removidas.
     *
     * @param {number[]} keysToDelete
     * @returns {number}
     */
    deleteMany(keysToDelete) {
        if (!Array.isArray(keysToDelete)) throw new TypeError("keysToDelete must be an array");
        return this.withViews((keys, left, right, balance, height) => {
            let removed = 0;
            for (const key of keysToDelete) {
                this.root = this.removeNode(this.root, key, keys, left, right, balance, height);
                if (this._deleteRemoved) {
                    removed++;
                    this.arrangement++;
                }
            }
            return removed;
        });
    }

    /**
     * Percorre a árvore em ordem simétrica.
     */
    *inOrder() {
        const version = this.arrangement;
        const stack = [];
        let current = this.root;

        while (current !== 0 || stack.length !== 0) {
            const entry = this.withViews((keys, left, right) => {
                if (version !== this.arrangement) throw new Error("AVLTree modified during iteration");

                while (current !== 0) {
                    stack.push(current);
                    current = left[current];
                }

                const index = stack.pop();

                current = right[index];

                return [keys[index], this.value[keys[index]]];
            });

            yield entry;
        }
    }

    /**
     * Percorre a árvore em pré-ordem.
     */
    *preOrder() {
        const version = this.arrangement;
        const stack = this.root === 0 ? [] : [this.root];

        while (stack.length !== 0) {
            const entry = this.withViews((keys, left, right) => {
                if (version !== this.arrangement) throw new Error("AVLTree modified during iteration");

                const index = stack.pop();

                if (right[index] !== 0) stack.push(right[index]);
                if (left[index] !== 0) stack.push(left[index]);

                return [keys[index], this.value[keys[index]]];
            });

            yield entry;
        }
    }

    /**
     * Percorre a árvore em pós-ordem.
     */
    *postOrder() {
        const version = this.arrangement;
        const stack = [];
        let current = this.root;
        let lastVisited = 0;

        while (current !== 0 || stack.length !== 0) {
            const entry = this.withViews((keys, left, right) => {
                if (version !== this.arrangement) throw new Error("AVLTree modified during iteration");

                while (current !== 0) {
                    stack.push(current);
                    current = left[current];
                }

                const index = stack[stack.length - 1];

                if (right[index] !== 0 && right[index] !== lastVisited) {
                    current = right[index];
                    return null;
                }

                stack.pop();
                lastVisited = index;

                return [keys[index], this.value[keys[index]]];
            });

            if (entry !== null) yield entry;
        }
    }

    /**
     * Itera sobre as chaves em ordem crescente.
     */
    *keys() {
        for (const [key] of this.inOrder()) yield key;
    }

    /**
     * Itera sobre os valores em ordem crescente de chave.
     */
    *values() {
        for (const [, value] of this.inOrder()) yield value;
    }

    /**
     * Itera sobre os pares [chave, valor].
     */
    *entries() {
        yield* this.inOrder();
    }

    /**
     * Iterador padrão da árvore.
     */
    *[Symbol.iterator]() {
        yield* this.inOrder();
    }

    /**
     * Itera sobre os elementos compreendidos em um intervalo de chaves.
     *
     * @param {number} start
     * @param {number} end
     * @param {boolean} [inclusive=true]
     */
    *inBetween(start, end, inclusive = true) {
        if (!Number.isInteger(start) || start < 0 || start > 0xFFFFFFFF) {
            throw new RangeError("start must be an unsigned 32-bit integer");
        }

        if (!Number.isInteger(end) || end < 0 || end > 0xFFFFFFFF) {
            throw new RangeError("end must be an unsigned 32-bit integer");
        }

        if (typeof inclusive !== "boolean") throw new TypeError("inclusive must be a boolean");

        if (start > end) return;

        const version = this.arrangement;
        const stack = [];
        let current = this.root;

        while (current !== 0 || stack.length !== 0) {
            const entry = this.withViews((keys, left, right) => {
                if (version !== this.arrangement) throw new Error("AVLTree modified during iteration");

                while (current !== 0) {
                    const key = keys[current];

                    if (key < start || (!inclusive && key === start)) {
                        current = right[current];
                    } else {
                        stack.push(current);
                        current = left[current];
                    }
                }

                if (stack.length === 0) return null;

                const index = stack.pop();
                const key = keys[index];

                if (key > end || (!inclusive && key === end)) return null;

                current = right[index];

                return [key, this.value[key]];
            });

            if (entry === null) return;

            yield entry;
        }
    }

    /**
     * Valida a consistência estrutural da árvore AVL.
     */
    validate() {
        return this.withViews((keys, left, right, balance, height) => {
            const visited = new Set();

            const visit = (index, min, max) => {
                if (index === 0) return { height: 0, count: 0 };

                if (visited.has(index)) {
                    throw new Error(`Cycle or duplicate node reference at index ${index}`);
                }

                visited.add(index);

                const key = keys[index];

                if (!(key > min && key < max)) {
                    throw new Error(`BST ordering violation at node ${index}`);
                }

                const l = visit(left[index], min, key);
                const r = visit(right[index], key, max);

                const expectedHeight = 1 + Math.max(l.height, r.height);
                const expectedBalance = r.height - l.height;

                if (Math.abs(expectedBalance) > 1) {
                    throw new Error(`AVL balance violation at node ${index}`);
                }

                if (height[index] !== expectedHeight) {
                    throw new Error(`Height mismatch at node ${index}`);
                }

                if (this.getBalance(balance, index) !== expectedBalance) {
                    throw new Error(`Packed balance mismatch at node ${index}`);
                }

                return { height: expectedHeight, count: l.count + r.count + 1 };
            };

            const result = visit(this.root, -Infinity, Infinity);

            if (result.count !== this.size) {
                throw new Error(`Size mismatch: expected ${this.size}, found ${result.count}`);
            }

            return {
                valid: true,
                size: result.count,
                height: result.height,
                capacity: this.capacity,
                head: keys[this.root]
            };
        });
    }
}

/**
 * Representa um erro ocorrido durante a desserialização de uma AVLTree.
 *
 * @extends Error
 */
export class AVLTreeDeserializationError extends Error {
    constructor(message, options) {
        super(message, options);
    }
}


function report(label, operations, duration) {
    const opsPerSec = operations / (duration / 1000);
    console.log(`[${label}] ${opsPerSec.toLocaleString(undefined, { maximumFractionDigits: 2 })} ops/sec (${(opsPerSec / 1_000_000).toFixed(2)} MOps/s) - Tempo: ${duration.toFixed(2)}ms`);
}

function runBenchmark() {
    const iterations = 1_000_000;
    const entries = Array.from({ length: iterations }, (_, key) => [key, key]);
    const keys = Array.from({ length: iterations }, (_, key) => key);
    const tree = new AVLTree();

    console.log(`Iniciando benchmark com ${iterations.toLocaleString()} operações...\\n`);

    let start = performance.now();
    for (const [key, value] of entries) tree.insert(key, value);
    let duration = performance.now() - start;
    console.log(`${tree.size} elementos na árvore`);
    report("insert individual (crescimento automático)", iterations, duration);
    console.log(tree.validate());

    start = performance.now();
    for (const key of keys) tree.hasTree(key);
    duration = performance.now() - start;
    report("hasTree (busca AVL)", iterations, duration);

    start = performance.now();
    for (const key of keys) tree.has(key);
    duration = performance.now() - start;
    report("has (índice auxiliar Object)", iterations, duration);

    let count = 0;
    start = performance.now();
    for (const entry of tree.inBetween(400_000, 600_000)) count++;
    duration = performance.now() - start;
    console.log(`${count} elementos percorridos`);
    report("inBetween (elementos efetivamente emitidos)", count, duration);

    start = performance.now();
    const removed = tree.deleteMany(keys);
    duration = performance.now() - start;
    report("deleteMany (remoção em lote)", removed, duration);
    console.log(tree.validate());

    const batchTree = new AVLTree(iterations);
    start = performance.now();
    const inserted = batchTree.insertMany(entries);
    duration = performance.now() - start;
    report("insertMany (capacidade pré-reservada)", inserted, duration);
    console.log(batchTree.validate());
}

runBenchmark();
