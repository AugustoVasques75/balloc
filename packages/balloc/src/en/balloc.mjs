import { encode, decode } from 'cbor-x';

/**
 * Flag indicating an invalid or unknown value.
 */
const UNKNOWN = 0xFFFFFFFF >>> 0;

/**
 * Maps bucket identifiers to the TypedArray constructor and
 * the element width in bits.
 *
 * Integers support 8-, 16-, 32-, and 64-bit widths; floating-point values
 * support 16, 32, and 64 bits. The suffixes are u (unsigned integer),
 * i (signed integer), and f (floating-point).
 *
 * The identifier follows the [width][type] format, for example, 32u,
 * 64i or 32f.
 */
const BUCKET_MAPPING = Object.freeze({
    "8u": { type: "Uint8", bits: 8 },
    "16u": { type: "Uint16", bits: 16 },
    "32u": { type: "Uint32", bits: 32 },
    "64u": { type: "BigUint64", bits: 64 },
    "8i": { type: "Int8", bits: 8 },
    "16i": { type: "Int16", bits: 16 },
    "32i": { type: "Int32", bits: 32 },
    "64i": { type: "BigInt64", bits: 64 },
    "16f": { type: "Float16", bits: 16 },
    "32f": { type: "Float32", bits: 32 },
    "64f": { type: "Float64", bits: 64 }
});

/**
 * Bucket types supported by the allocator:
 * - Unsigned integers: '8u', '16u', '32u', '64u'
 * - Signed integers: '8i', '16i', '32i', '64i'
 * - Floating-point: '16f', '32f', '64f'
 *
 * @typedef {'8u'|'16u'|'32u'|'64u'|'8i'|'16i'|'32i'|'64i'|'16f'|'32f'|'64f'} BucketType
 */




/**
 * Checks whether a value is a TypedArray instance.
 * 
 * @param {any} val - Value to test.
 * @returns {boolean} `true` if the value is a TypedArray; otherwise `false`.
 */
const isTypedArray = (val) => ArrayBuffer.isView(val) && !(val instanceof DataView);

/**
 * Contract for a synchronous data-ingestion adapter.
 *
 * The adapter receives the Balloc instance and uses its public API to
 * store the data, returning the handler identifying the main block.
 *
 * @typedef {Object} FormatAdapter
 * @property {(allocator: Balloc) => *} load - Loads the data into the allocator
 * and returns the operation result. Balloc passes this value through without validating it.
 */

/**
 * Memory block allocator with monotonic handles and typed views.
 *
 * Each allocation has its own ArrayBuffer; the instance keeps the blocks
 * in a handler-indexed registry and tracks each block's occupancy.
 */
export default class Balloc {

    /**
     * Creates an allocator instance.
     *
     * Initializes the limit used to validate allocation requests,
     * the optional default bucket type, and the structures that associate
     * handles with blocks. Each block receives its own ArrayBuffer
     * when alloc() is called.
     *
     * @param {number|null} [size=0x80000000] Limit used to validate
     * the size requested by alloc(). Must be a safe integer
     * between 2 and 0x80000000.
     * @param {BucketType|null} [bucketSize=null] Default bucket type.
     * When set, it takes precedence over bucketType in alloc().
     * @throws {RangeError} If size or bucketSize is invalid.
     */
    constructor(size = null, bucketSize = null) {
        size = size ?? 0x80000000;
        if (!Number.isSafeInteger(size) || size < 2 || size > 0x80000000) throw new RangeError(`Parameter size must be in range [2, 0x80000000] but size is ${size}`);

        if (bucketSize !== null && !BUCKET_MAPPING[bucketSize]) {
            throw new RangeError(`bucketSize must be in ([ 8 || 16 || 32 || 64][ u || i ]) || ([ 16 || 32 || 64][ f ]) but I found ${bucketSize}`);
        }

        this.maxByteSize = size;
        this.bucketSize = bucketSize;
        this.bus = Object.create(null);
        this.lastHandler = 0;
    }


    /**
     * Allocates a memory block and returns its handle.
     *
     * size specifies the ArrayBuffer size in bytes. The typed view is
     * selected by bucketType and contains the number of elements
     * that fit this buffer size. If the instance has
     * bucketSize set, it takes precedence over bucketType.
     *
     * Each allocation receives a monotonic handle that is never reused. The identifier
     * space is limited to 32 unsigned bits.
     *
     * @param {number} [size=16] ArrayBuffer size in bytes. Must be
     * a safe integer greater than or equal to 2 and less than maxByteSize.
     * @param {BucketType} [bucketType="32u"] Typed view type.
     * @returns {number} Handle of the allocated block.
     * @throws {RangeError} If the bucket type or size is invalid.
     */
    alloc(size = 16, bucketType = "32u") {
        bucketType = this.bucketSize ?? bucketType;
        if (!BUCKET_MAPPING[bucketType]) {
            throw new RangeError(`bucketSize must be in ([ 8 || 16 || 32 || 64][ u || i ]) || ([ 16 || 32 || 64][ f ]) but I found ${bucketType}`);
        }
        if (!Number.isSafeInteger(size) || size < 2 || size >= this.maxByteSize || size % (BUCKET_MAPPING[bucketType].bits / 8) !== 0) throw new RangeError(`Parameter size must be an aligned integer in range [2, ${this.maxByteSize}) for ${bucketType}`);

        if (this.lastHandler >= 0xFFFFFFFF) throw new RangeError("Handler space exhausted");
        const newHandler = ++this.lastHandler;
        const dataBuffer = new ArrayBuffer(size);
        const dataBus = new globalThis[`${BUCKET_MAPPING[bucketType].type}Array`](dataBuffer);
        const newPack = this.bus[newHandler] = Object.create(null);

        newPack.bucketType = bucketType;
        newPack.dataBuffer = dataBuffer;
        newPack.dataBus = dataBus;
        newPack.occupied = 0;
        newPack.borrowed = 0;

        return newHandler;
    }

    /**
     * Replaces a block's storage with a buffer of greater capacity.
     *
     * newSize is expressed in elements. If omitted or null, the capacity
     * doubles; the result is capped by maxByteSize converted to
     * elements according to BYTES_PER_ELEMENT. The occupied elements are
     * copied to the new buffer.
     *
     * @param {number} handler Block handle.
     * @param {number|null} [newSize=null] New capacity in elements.
     * @returns {void}
     * @throws {Error} If the handle does not exist or the block is borrowed.
     * @throws {RangeError} If the new capacity is not a safe integer
     * greater than the current capacity.
     */
    realloc(handler, newSize = null) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");

        const pack = this.bus[handler];
        if (pack.borrowed) throw new Error("Block is borrowed");

        const oldCapacity = pack.dataBus.length;
        if (newSize !== null && (!Number.isSafeInteger(newSize) || newSize <= oldCapacity)) throw new RangeError("Invalid reallocation size");

        const maxCapacity = Math.floor((this.maxByteSize - 1) / pack.dataBus.BYTES_PER_ELEMENT);
        const newCapacity = Math.min(newSize ?? oldCapacity * 2, maxCapacity);
        if (newCapacity <= oldCapacity) throw new RangeError("Invalid reallocation size");

        const newBuffer = new ArrayBuffer(newCapacity * pack.dataBus.BYTES_PER_ELEMENT);
        const newDataBus = new globalThis[`${BUCKET_MAPPING[pack.bucketType].type}Array`](newBuffer);

        newDataBus.set(pack.dataBus.subarray(0, pack.occupied));

        pack.dataBuffer = newBuffer;
        pack.dataBus = newDataBus;
    }

    /**
     * Reduces the block capacity to an amount calculated from
     * its occupancy.
     *
     * The new capacity is the smallest power of two that can hold the occupied
     * elements, with a minimum of two elements. The method creates a new ArrayBuffer
     * and copies the occupied elements. If the calculated capacity is not smaller
     * than the current capacity, a RangeError is thrown. No region recycling or
     * heap compaction is performed.
     *
     * @param {number} handler Block handle.
     * @returns {void}
     * @throws {Error} If the handle does not exist or the block is borrowed.
     * @throws {RangeError} If the calculated capacity is not smaller than the current capacity.
     */
    shrink(handler) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");

        const pack = this.bus[handler];
        if (pack.borrowed) throw new Error("Block is borrowed");

        const oldCapacity = pack.dataBus.length;
        const newCapacity = 2 ** Math.ceil(Math.log2(Math.max(2, pack.occupied)));

        if (newCapacity >= oldCapacity) return;
        if (!Number.isSafeInteger(newCapacity)) throw new RangeError("Invalid reallocation size");

        const newBuffer = new ArrayBuffer(newCapacity * pack.dataBus.BYTES_PER_ELEMENT);
        const newDataBus = new globalThis[`${BUCKET_MAPPING[pack.bucketType].type}Array`](newBuffer);

        newDataBus.set(pack.dataBus.subarray(0, pack.occupied));

        pack.dataBuffer = newBuffer;
        pack.dataBus = newDataBus;
    }

/**
     * Frees a block and permanently invalidates its handle.
     *
     * Removes the entry from bus. Handles are not reused. There is no
     * coalescing or recycling of regions in a shared heap.
     *
     * @param {number} handler Handle of the block to free.
     * @returns {void}
     * @throws {Error} If the handle does not exist or the block is borrowed.
     */
    free(handler) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");

        const pack = this.bus[handler];
        if (pack.borrowed) throw new Error("Block is borrowed");

        delete this.bus[handler];
    }
    // ========== RECYCLING ==========



    // ========== GARBAGE COLLECTION ==========

 

    // ========== SCHEDULING ==========


    // ========== STACK OPERATIONS ==========

    /**
     * Adds an element to the end of the block's occupied sequence.
     *
     * The element is written to the first free position after the last occupied
     * element. The block's occupancy is incremented only when space is available
     * within its capacity.
     *
     * @param {number} handler - Block handle.
     * @param {number} value - Value to insert.
     * @returns {boolean} `true` se o valor foi inserido; `false` se o bloco
     * if no space is available.
     * @throws {Error} If the handle is invalid or corrupted, or the block is borrowed by withView().
     * 
     */
    push(handler, value) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];

        if (pack.borrowed) {
            throw new Error("Block is borrowed");
        }

        if (pack.occupied >= pack.dataBus.length) return false;
        pack.dataBus[pack.occupied++] = value;
        return true;
    }

    /**
     * Removes and returns the last occupied element. If the block is empty,
     * returns undefined without changing its occupancy.
     *
     * @param {number} handler Block handle.
     * @returns {number|bigint|undefined} Value at the index immediately before
     * the occupancy is decremented.
     * @throws {Error} If the handle does not exist or the block is borrowed.
     */
    pop(handler) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];

        if (pack.borrowed) {
            throw new Error("Block is borrowed");
        }

        if (pack.occupied === 0) return undefined;
        return pack.dataBus[--pack.occupied];
    }

    /**
     * Returns the last occupied element without removing it.
     *
     * @param {number} handler - Block handle.
     * @returns {number|undefined} Last occupied value, or `undefined` if the
     * block is empty.
     * @throws {Error} If the handle does not exist or the block is borrowed.
     */
    peek(handler) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];

        if (pack.borrowed) {
            throw new Error("Block is borrowed");
        }

        return pack.dataBus[pack.occupied - 1];
    }

    // ========== QUEUE OPERATIONS ==========

    /**
     * Shifts the occupied elements one position toward the end of the block.
     *
     * Runs copyWithin(1, 0, occupied) on the typed view. The
     * value argument is not used, occupancy is not changed, and the method returns
     * the typed view itself.
     *
     * @param {number} handler Block handle.
     * @param {number} value Currently unused parameter.
     * @returns {TypedArray} Typed view of the block.
     * @throws {Error} If the handle does not exist or the block is borrowed.
     */
    nudge(handler, value) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");

        const pack = this.bus[handler];
        if (pack.borrowed) throw new Error("Block is borrowed");
        if (pack.occupied >= pack.dataBus.length) return false;

        pack.dataBus.copyWithin(1, 0, pack.occupied);
        pack.dataBus[0] = value;
        pack.occupied++;
        return true;
    }

    /**
     * Returns the value in the first slot and shifts the remaining occupied
     * elements one position toward the beginning of the block.
     *
     * The implementation does not decrement occupancy after shifting.
     *
     * @param {number} handler Block handle.
     * @returns {number|bigint|undefined} Value stored in the first slot.
     * @throws {Error} If the handle does not exist or the block is borrowed.
     */
    pull(handler) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");

        const pack = this.bus[handler];
        if (pack.borrowed) throw new Error("Block is borrowed");
        if (pack.occupied === 0) return undefined;

        const result = pack.dataBus[0];
        pack.dataBus.copyWithin(0, 1, pack.occupied);
        pack.occupied--;
        return result;
    }

    /**
     * Returns the value stored in the block's first slot.
     *
     * Reading does not change occupancy. The method does not check the borrowed flag.
     *
     * @param {number} handler Block handle.
     * @returns {number|bigint|undefined} Value in the first slot.
     * @throws {Error} If the handle does not exist.
     */
    head(handler) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        return this.bus[handler].dataBus[0];
    }

    // ========== RANDOM ACCESS ==========

    /**
     * Checks whether a value is present among the block's occupied elements.
     *
     * The search is performed directly on the auxiliary `TypedArray` and considers
     * only the currently occupied range, not the entire physical capacity
     * reserved.
     *
     * @param {number} handler - Block handle.
     * @param {number} value - Value to search for.
     * @returns {boolean} `true` if `value` is present among the
     * occupied elements; otherwise, `false`.
     * @throws {Error} Se o handler for inválido ou estiver corrompido.
     */
    has(handler, value) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];
        return pack.dataBus.subarray(0, pack.occupied).includes(value);
    }

    /**
     * Finds the first occurrence of an element in the block's occupied sequence.
     *
     *
     * @param {number} handler - Block handle.
     * @param {number|bigint} searchElement - Element to find.
     * @param {number} [fromIndex=0] - Index from which the search starts.
     * @returns {number} Index of the first occurrence, or `-1` if the
     * elemento não for encontrado ou se o block is empty.
     * @throws {Error} Se o handler for inválido ou estiver corrompido.
     */
    indexOf(handler, searchElement, fromIndex = 0) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];
        return pack.dataBus.subarray(0, pack.occupied).indexOf(searchElement, fromIndex);
    }

    /**
     * Finds the last occurrence of an element in the block's occupied sequence.
     *
     * By default, the search starts at the last occupied element.
     *
     * @param {number} handler - Block handle.
     * @param {number|bigint} searchElement - Element to find.
     * @param {number} [fromIndex=-1] - Index from which the search starts.
     * @returns {number} Index of the last occurrence, or `-1` if the
     * elemento não for encontrado ou se o block is empty.
     * @throws {Error} Se o handler for inválido ou estiver corrompido.
     */
    lastIndexOf(handler, searchElement, fromIndex = -1) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];
        return pack.dataBus.subarray(0, pack.occupied).lastIndexOf(searchElement, fromIndex);
    }


    /**
    * Returns the occupied element at a zero-based index.
    *
    * Indices outside the `[0, occupied)` range are not considered errors and
    * result in `undefined`.
    *
    * @param {number} handler - Block handle.
    * @param {number} index - Zero-based index of the element.
    * @returns {number|undefined} Value stored at the index, or `undefined` if
    * the index is outside the occupied region.
    * @throws {Error} Se o handler for inválido ou estiver corrompido.
    */
    get(handler, index) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];

        if (index < 0 || index >= pack.occupied) return undefined;

        return pack.dataBus[index];
    }

    /**
     * Replaces the value stored at an occupied index.
     *
     * The operation does not change block occupancy. Indices outside the
     * `[0, occupied)` range are ignored and result in `false`.
     *
     * @param {number} handler - Block handle.
     * @param {number} index - Zero-based index of the element.
     * @param {number} value - New value.
     * @returns {boolean} `true` se o valor foi gravado; `false` se o índice
     * is outside the occupied region.
     * @throws {Error} If the handle is invalid or corrupted, or the block is borrowed by withView().
     */
    set(handler, index, value) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];

        if (pack.borrowed) {
            throw new Error("Block is borrowed");
        }

        if (index < 0 || index >= pack.occupied) return false;

        pack.dataBus[index] = value;
        return true;
    }

    // ============= MISCELLANEOUS ===============

    /**
     * Resets the block's occupancy and fills its entire physical capacity with
     * the same value.
     *
     * Filling covers all available slots, not just the
     * currently occupied elements. After the operation, the block is considered
     * empty regardless of the value used to fill it.
     *
     * @param {number} handler - Block handle.
     * @param {number} [value=0] - Value used to fill all slots.
     * @returns {void}
     * @throws {Error} If the handle is invalid or corrupted, or the block is borrowed by withView().
     */
    clear(handler, value = 0) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];

        if (pack.borrowed) {
            throw new Error("Block is borrowed");
        }

        pack.dataBus.fill(value);
        pack.occupied = 0;
    }


    /**
     * Fills the typed view using the supplied bounds.
     *
     * The operation delegates filling to TypedArray.prototype.fill().
     * Because end defaults to null and is passed explicitly, it is
     * converted to zero by the native API; therefore, the default call
     * normally fills no elements. Regardless of the range,
     * the implementation sets occupancy to the view's total length.
     *
     * @param {number} handler Block handle.
     * @param {number|bigint} value Valor usado no preenchimento.
     * @param {number} [start=0] Starting index.
     * @param {number} [end=pack.dataBus.length] Exclusive end index.
     * @returns {void}
     * @throws {Error} If the handle does not exist or the block is borrowed.
     */
    fill(handler, value, start = 0, end = undefined) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");

        const pack = this.bus[handler];
        if (pack.borrowed) throw new Error("Block is borrowed");

        const finalEnd = end === undefined ? pack.dataBus.length : end;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(finalEnd) || start < 0 || finalEnd < start || finalEnd > pack.dataBus.length) {
            throw new RangeError("Invalid fill range");
        }

        pack.dataBus.fill(value, start, finalEnd);
        pack.occupied = Math.max(pack.occupied, finalEnd);
    }

    /**
     * Fills all physical slots in the block with a value and marks the entire
     * capacity as occupied.
     *
     * Unlike `clear()`, this operation results in a fully
     * occupied block.
     *
     * @param {number} handler - Block handle.
     * @param {number} value - Valor utilizado no preenchimento.
     * @returns {void}
     * @throws {Error} If the handle is invalid or corrupted, or the block is borrowed by withView().
     */
    fillAll(handler, value) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];

        if (pack.borrowed) {
            throw new Error("Block is borrowed");
        }

        pack.dataBus.fill(value);
        pack.occupied = pack.dataBus.length;
    }

    /**
     * Copies elements from an `Array` or `TypedArray` to the beginning of the block.
     *
     * The copied amount is limited by the block's capacity. Occupancy is
     * updated to the greater of the previous occupancy and the amount
     * actually copied; therefore, a call to `put()` does not reduce
     * existing occupancy when given a shorter sequence.
     *
     * For an `Array`, only the first elements that fit are copied.
     * For a `TypedArray`, a subarray of the source is used without an
     * intermediate copy.
     *
     * @param {number} handler - Block handle.
     * @param {Array|TypedArray} data - Sequence of values to copy.
     * @returns {void}
     * @throws {Error} If the handle is invalid or corrupted, or the block is borrowed by withView().
     * @throws {TypeError} If `data` is neither an `Array` nor a `TypedArray`.
     */
    put(handler, data) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");

        const pack = this.bus[handler];
        if (pack.borrowed) throw new Error("Block is borrowed");

        if (!Array.isArray(data) && !isTypedArray(data)) {
            const actual = data?.constructor?.name ?? (data === null ? "null" : typeof data);
            throw new TypeError(`data must be Array or TypedArray, but ${actual} was given.`);
        }

        const length = Math.min(pack.dataBus.length, data.length);

        if (Array.isArray(data)) pack.dataBus.set(data.slice(0, length), 0);
        else pack.dataBus.set(data.subarray(0, length), 0);

        pack.occupied = Math.max(length, pack.occupied);
    }

    /**
    * Returns a copy of the elements currently occupied by the block.
    *
    * The result is a `TypedArray` of the same type configured by
    * `bucketSize`. Unoccupied physical capacity is not included in the result.
    *
    * The operation does not expose the internal storage directly:
    * `TypedArray.prototype.slice()` produces a copy with independent
    * storage.
    *
    * @param {number} handler - Block handle.
    * @returns {TypedArray} Copy of the elements occupied by the block. When
    * the block is empty, returns an empty `TypedArray` of the configured type.
    * @throws {Error} Se o handler for inválido ou estiver corrompido.
    */
    pick(handler) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");

        const pack = this.bus[handler];
        return pack.dataBus.slice(0, pack.occupied);
    }

/**
     * Executes a synchronous callback with direct subviews of one or more blocks.
     *
     * The arguments contain one or more handles, followed by a function.
     * Each view covers only the occupied elements and shares the block's
     * storage. The blocks are marked as borrowed during
     * execution and released in finally, even if the callback throws
     * an exception. Duplicate handles are not allowed.
     *
     * The views must not be retained or used after the callback returns.
     *
     * @param {...(number|Function)} args Handles followed by the callback.
     * @returns {*} Value returned by the callback.
     * @throws {TypeError} If a handle or callback is missing, or if the last
     * argument is not a function.
     * @throws {Error} If any handle does not exist, is duplicated,
     * or is already borrowed.
     */
    withView(...args) {
        if (args.length < 2) throw new TypeError("At least one handler and one callback are required");

        const lastIndex = args.length - 1;
        const callback = args[lastIndex];
        if (typeof callback !== "function") throw new TypeError("callback must be a function");

        const lookup = Object.create(null);
        const acquired = [];
        const views = [];

        try {
            for (let i = 0; i < lastIndex; i++) {
                const handler = args[i];

                if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");
                if (Object.hasOwn(lookup, handler)) throw new Error("Duplicate handler");

                const pack = this.bus[handler];
                if (pack.borrowed) throw new Error("Block is already borrowed");

                pack.borrowed = true;
                lookup[handler] = true;
                acquired.push(pack);
                views.push(pack.dataBus.subarray(0, pack.occupied));
            }

            return callback(...views);
        } finally {
            for (let i = 0; i < acquired.length; i++) acquired[i].borrowed = false;
        }
    }
    // ======== CAPACITY IN SLOTS ==========

    /**
     * Returns the block's physical capacity in bytes.
     *
     * Capacity is the space reserved for all slots in the
     * block, regardless of how many elements are currently
     * occupied.
     *
     * @param {number} handler - Block handle.
     * @returns {number} Physical capacity of the block, in bytes.
     * @throws {Error} Se o handler for inválido ou estiver corrompido.
     */
    byteSize(handler) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");
        return this.bus[handler].dataBus.byteLength;
    }

    /**
     * Returns the number of elements currently occupied in the block.
     *
     * @param {number} handler - Block handle.
     * @returns {number} Número de elementos occupied.
     * @throws {Error} Se o handler for inválido ou estiver corrompido.
     */
    occupied(handler) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");
        return this.bus[handler].occupied;
    }

    /**
     * Returns the block capacity as a number of elements.
     *
     * The value corresponds to the total number of physically reserved slots,
     * not the number currently occupied.
     *
     * @param {number} handler - Block handle.
     * @returns {number} Total number of slots available in the block.
     * @throws {Error} Se o handler for inválido ou estiver corrompido.
     */
    length(handler) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");
        return this.bus[handler].dataBus.length;
    }

    /**
     * Checks whether the memory block has reached its allocation capacity.
     *
     * A block is considered full when the number of occupied elements
     * equals its total allocated capacity, leaving no available positions
     * to store new elements.
     *
     * @param {number} handler - Block handle.
     * @returns {boolean} `true` if the block is full; otherwise, `false`.
     * @throws {Error} Se o handler for inválido ou estiver corrompido.
     */
    isFull(handler) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");
        const pack = this.bus[handler];
        return pack.occupied === pack.dataBus.length;
    }

    // ==========OPERATIONS BETWEEN BLOCKS=============

    /**
     * Copies occupied elements from one block to the beginning of another.
     *
     * The copied amount is the minimum of the source occupancy, destination
     * capacity, and slots. The copy uses TypedArray.prototype.set(), converting
     * values according to the destination view type. Destination occupancy
     * becomes the greater of the previous occupancy and the number of
     * copied elements.
     *
     * @param {number} source Handle of the source block.
     * @param {number} destination Handle of the destination block.
     * @param {number} [slots=UNKNOWN] Maximum number of elements to copy.
     * @returns {TypedArray} Typed view of the destination block.
     * @throws {Error} If either handle does not exist or the destination is borrowed.
     */
    copy(source, destination, slots = UNKNOWN) {
        if (!Object.hasOwn(this.bus, source)) throw new Error("Invalid or corrupted handle");
        if (!Object.hasOwn(this.bus, destination)) throw new Error("Invalid or corrupted handle");

        const src = this.bus[source];
        const dest = this.bus[destination];

        if (dest.borrowed) throw new Error("Block is borrowed");

        if (!Number.isSafeInteger(slots) || slots < 0) throw new RangeError("Invalid copy slot count");

        const count = Math.min(src.occupied, dest.dataBus.length, slots);
        dest.dataBus.set(src.dataBus.subarray(0, count), 0);
        dest.occupied = Math.max(dest.occupied, count);

        return dest.dataBus;
    }

    /**
     * Copies a region of elements within the same block.
     *
     * Indices are zero-based and follow the semantics of
     * `Array.prototype.copyWithin()`: `target` identifies the destination position,
     * `start` the source starting position, and `length` the maximum number of
     * elements to copy.
     *
     * Negative indices are interpreted relative to the end of the block's
     * capacity. After normalization, the indices are clamped to the physical
     * capacity. The copied amount is also limited by the elements
     * actually occupied and by the space available from `target`.
     *
     * The operation supports overlapping regions and can increase the block's
     * occupancy when the destination range extends beyond the current occupancy.
     *
     * @param {number} handler - Block handle.
     * @param {number} target - Starting destination index.
     * @param {number} start - Starting source index.
     * @param {number} length - Número máximo de elements to copy.
     * @returns {Uint8Array} The `dataBus` after the operation.
     * @throws {Error} If the handle is invalid or corrupted, or the block is borrowed by withView().
     */
    copyWithin(handler, target, start, length) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");

        const pack = this.bus[handler];
        if (pack.borrowed) throw new Error("Block is borrowed");

        const slots = pack.dataBus.length;

        if (![target, start, length].every(Number.isFinite)) throw new RangeError("Invalid copyWithin range");

        target = Math.trunc(target);
        start = Math.trunc(start);
        length = Math.trunc(length);

        if (target < 0) target += slots;
        if (start < 0) start += slots;

        target = Math.max(0, Math.min(target, slots));
        start = Math.max(0, Math.min(start, slots));

        length = Math.max(0, Math.min(length, pack.occupied - start, slots - target));

        if (length === 0) return pack.dataBus;

        pack.dataBus.copyWithin(target, start, start + length);
        pack.occupied = Math.max(pack.occupied, target + length);

        return pack.dataBus;
    }

    /**
     * Appends the occupied elements of `source` to the end of `target`.
     *
     * The copied amount is limited by the number of occupied elements in the
     * source and by the remaining free space in the destination capacity.
     *
     * The operation supports `target` and `source` referring to the same block.
     * In this case, the copy is performed within the block itself and
     * preserves the overlapping-region semantics of `copyWithin()`.
     *
     * @param {number} target - Handle of the block that will receive the elements.
     * @param {number} source - Handle of the block whose elements will be
     * appended.
     * @returns {number} Número de elementos efetivamente appended.
     * @throws {Error} If the handles are invalid or corrupted
     * or the destination block is borrowed by withView().
     */
    append(target, source) {
        if (!Object.hasOwn(this.bus, target)) throw new Error("Invalid or corrupted handle");
        if (!Object.hasOwn(this.bus, source)) throw new Error("Invalid or corrupted handle");

        const dest = this.bus[target];
        const src = this.bus[source];

        if (dest.borrowed) throw new Error("Block is borrowed");

        const count = Math.min(dest.dataBus.length - dest.occupied, src.occupied);
        if (count === 0) return 0;

        if (dest === src) {
            dest.dataBus.copyWithin(dest.occupied, 0, count);
        } else {
            dest.dataBus.set(src.dataBus.subarray(0, count), dest.occupied);
        }

        dest.occupied += count;
        return count;
    }

    /**
     * Creates an independent copy of a block.
     *
     * The original view size is passed to alloc() as a size in bytes.
     * For types with more than one byte per element, the resulting capacity
     * may be smaller than the original; in that case, set() may throw a RangeError
     * when attempting to copy the entire view. The view's elements are copied,
     * including those outside the occupied region.
     *
     * The new block receives its own handle.
     *
     * @param {number} handler - Handle of the block to clone.
     * @returns {number} Handle of the new block.
     * @throws {Error} Se o handler for inválido ou estiver corrompido.
     */
    clone(handler) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");

        const pack = this.bus[handler];
        const cloned = this.alloc(pack.dataBus.byteLength, pack.bucketType);
        const clonePack = this.bus[cloned];

        clonePack.dataBus.set(pack.dataBus);
        clonePack.occupied = pack.occupied;

        return cloned;
    }

    /**
     * Swaps the block objects associated with two handles.
     *
     * The operation swaps the references stored in bus; it does not copy data
     * or change the numeric handles. After the swap, each handle points
     * to the block object previously associated with the other handle.
     *
     * @param {number} source First handle.
     * @param {number} target Second handle.
     * @returns {void}
     * @throws {Error} If either handle does not exist or either block is
     * borrowed.
     */
    swap(source, target) {
        if (!Object.hasOwn(this.bus, source)) throw new Error("Invalid or corrupted handle");
        if (!Object.hasOwn(this.bus, target)) throw new Error("Invalid or corrupted handle");

        const packA = this.bus[source];
        const packB = this.bus[target];

        if (packA.borrowed || packB.borrowed) throw new Error("Block is borrowed");

        this.bus[source] = packB;
        this.bus[target] = packA;
    }


    // ============= SERIALIZATION ==============

    /**
     * Serializes a block into a CBOR version 2 envelope.
     *
     * The envelope contains the bucket type, capacity in elements,
     * occupancy, and a copy of the occupied elements (payload). Encoding
     * is performed by cbor-x's encode().
     *
     * @param {number} handler Block handle.
     * @returns {Uint8Array} Serialized CBOR data.
     * @throws {Error} If the handle does not exist or the capacity
     * or occupancy metadata is inconsistent.
     */
    dump(handler) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");

        const pack = this.bus[handler];
        const capacity = pack.dataBus.length;

        if (!Number.isInteger(capacity) || capacity < 2 || capacity > 2 ** 31 || pack.occupied < 0 || pack.occupied > capacity) {
            throw new Error("Cannot serialize a block with invalid metadata");
        }

        const payload = pack.dataBus.slice(0, pack.occupied);

        return encode({
            v: 2,
            bucketType: pack.bucketType,
            capacity,
            occupied: pack.occupied,
            payload
        });
    }

    /**
     * Decodes a CBOR envelope and recreates the serialized block.
     *
     * Accepts only ArrayBuffer or Uint8Array. Validates the envelope structure,
     * version 2, bucket type, capacity, occupancy, and the type and
     * length of the payload. If the instance has bucketSize fixed in the
     * constructor, the serialized type must match it. The capacity
     * recorded in elements is converted to bytes before allocation.
     *
     * @param {Uint8Array|ArrayBuffer} serialized Buffer containing the CBOR envelope.
     * @returns {number} Handle of the restored block.
     * @throws {TypeError} If the input, envelope, or payload have
     * invalid types or structures.
     * @throws {Error} If the version is not 2 or the bucket type differs
     * from bucketSize when the instance has a fixed default type.
     * @throws {RangeError} If the capacity or occupancy is invalid.
     */
    load(serialized) {
        if (!(serialized instanceof ArrayBuffer) && !(serialized instanceof Uint8Array)) {
            throw new TypeError("serialized must be an ArrayBuffer or Uint8Array");
        }

        const envelope = decode(serialized instanceof ArrayBuffer ? new Uint8Array(serialized) : serialized);

        if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) {
            throw new TypeError("Invalid serialized block envelope");
        }

        if (envelope.v !== 2) throw new Error(`Unsupported serialized block version: ${envelope.v}`);

        if (!BUCKET_MAPPING[envelope.bucketType]) throw new TypeError(`Unsupported bucket type: ${envelope.bucketType}`);
        if (this.bucketSize !== null && envelope.bucketType !== this.bucketSize) {
            throw new Error(`Can't load data, ${this.bucketSize} expected but ${envelope.bucketType} found.`);
        }

        if (!Number.isSafeInteger(envelope.capacity) || envelope.capacity < 2 || envelope.capacity > 2 ** 31) {
            throw new RangeError("Invalid serialized block capacity");
        }

        if (!Number.isSafeInteger(envelope.occupied) || envelope.occupied < 0 || envelope.occupied > envelope.capacity) {
            throw new RangeError("Invalid serialized block occupancy");
        }

        const payload = envelope.payload;

        const mapping = BUCKET_MAPPING[envelope.bucketType];
        const TypedArray = globalThis[`${mapping.type}Array`];
        const bytesPerElement = mapping.bits / 8;
        if (!isTypedArray(payload) || payload.constructor !== TypedArray || payload.length !== envelope.occupied) {
            throw new TypeError(`Invalid payload: expected ${mapping.type}Array with ${envelope.occupied} elements`);
        }

        if (payload.BYTES_PER_ELEMENT !== bytesPerElement || payload.byteLength !== envelope.occupied * bytesPerElement) {
            throw new TypeError("Serialized payload has an invalid element size");
        }

        const handler = this.alloc(envelope.capacity * bytesPerElement, envelope.bucketType);
        const pack = this.bus[handler];

        pack.dataBus.set(payload);
        pack.occupied = envelope.occupied;

        return handler;
    }

    // ========== DATA INTEGRATION AND INGESTION ========== 

    /**
     * Loads data by delegating the operation to an adapter.
     *
     * The adapter must expose a load(allocator) function. It is called
     * synchronously with the current Balloc instance, and its return value
     * is passed through unchanged.
     *
     * @param {FormatAdapter} adapter Adapter implementing load(allocator).
     * @returns {*} Value returned by adapter.load(this).
     * @throws {TypeError} If the adapter does not exist or load is not a function.
     */
    loadData(adapter) {
        if (!adapter || typeof adapter.load !== "function") throw new TypeError("adapter must implement load(allocator)");
        return adapter.load(this);
    }

    // ============= UTILITIES ==============


}