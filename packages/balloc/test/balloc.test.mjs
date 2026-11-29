import { describe, it, expect, vi } from "vitest";
import Balloc from "balloc";

describe("Balloc 2.0.1", () => {
    describe("constructor and allocation", () => {
        it("initializes an empty registry and monotonic handler counter", () => {
            const memory = new Balloc();
            expect(Object.keys(memory.bus)).toHaveLength(0);
            expect(memory.lastHandler).toBe(0);
        });

        it.each([2, 4, 8, 16, 32, 64, 128])("accepts maxSize %i", size => {
            expect(() => new Balloc(size)).not.toThrow();
        });

        it.each([0, 1, -1, 2.5, NaN, Infinity, 0x80000001])("rejects invalid maxSize %s", size => {
            expect(() => new Balloc(size)).toThrow(RangeError);
        });

        it.each(["8u", "16u", "32u", "64u", "8i", "16i", "32i", "64i", "32f", "64f"])("accepts bucket type %s", type => {
            expect(() => new Balloc(128, type)).not.toThrow();
        });

        it("rejects unsupported bucket types", () => {
            for (const type of ["8f", "16x", "32", "128u", ""]) expect(() => new Balloc(128, type)).toThrow(RangeError);
        });

        it("allocates an independent ArrayBuffer for each block", () => {
            const memory = new Balloc(128);
            const a = memory.alloc(16, "8u");
            const b = memory.alloc(16, "8u");
            expect(memory.bus[a].dataBuffer).toBeInstanceOf(ArrayBuffer);
            expect(memory.bus[a].dataBuffer).not.toBe(memory.bus[b].dataBuffer);
            expect(memory.byteSize(a)).toBe(16);
            expect(memory.length(a)).toBe(16);
            expect(memory.occupied(a)).toBe(0);
        });

        it("allocates element capacity independently of TypedArray width", () => {
            const memory = new Balloc(128);
            const handler = memory.alloc(16, "32u");
            expect(memory.bus[handler].dataBus).toBeInstanceOf(Uint32Array);
            expect(memory.length(handler)).toBe(16);
            expect(memory.byteSize(handler)).toBe(64);
            const sixElements = memory.alloc(6, "32u");
            expect(memory.length(sixElements)).toBe(6);
            expect(memory.byteSize(sixElements)).toBe(24);
            expect(() => memory.alloc(128, "32u")).toThrow(RangeError);
        });

        it("uses the constructor bucket type as the default for every allocation", () => {
            const memory = new Balloc(128, "16u");
            const handler = memory.alloc(8, "8u");
            expect(memory.bus[handler].dataBus).toBeInstanceOf(Uint16Array);
        });

        it("rejects invalid allocation sizes and bucket types", () => {
            const memory = new Balloc(64);
            for (const size of [0, 1, -1, 2.5, NaN, Infinity, 64]) expect(() => memory.alloc(size)).toThrow(RangeError);
            expect(() => memory.alloc(8, "invalid")).toThrow(RangeError);
        });

        it("issues strictly increasing 32-bit handlers and never reuses freed identifiers", () => {
            const memory = new Balloc(128, "8u");
            const first = memory.alloc(8);
            memory.free(first);
            const second = memory.alloc(8);
            expect(second).toBeGreaterThan(first);
            expect(Object.hasOwn(memory.bus, first)).toBe(false);
            expect(Object.hasOwn(memory.bus, second)).toBe(true);
            expect(memory).not.toHaveProperty("holes");
        });

        it("throws instead of wrapping when the handler space is exhausted", () => {
            const memory = new Balloc(128, "8u");
            memory.lastHandler = 0xFFFFFFFF;
            expect(() => memory.alloc(8)).toThrow(RangeError);
            expect(Object.keys(memory.bus)).toHaveLength(0);
        });
    });

    describe("capacity management", () => {
        it("reallocates to an explicit element capacity and preserves occupied data", () => {
            const memory = new Balloc(128, "32u");
            const handler = memory.alloc(2);
            memory.put(handler, [11, 22]);
            memory.realloc(handler, 6);
            expect(memory.length(handler)).toBe(6);
            expect(memory.byteSize(handler)).toBe(24);
            expect(memory.pick(handler)).toEqual(new Uint32Array([11, 22]));
        });

        it("doubles capacity when realloc size is omitted", () => {
            const memory = new Balloc(128, "16u");
            const handler = memory.alloc(8);
            memory.put(handler, [7, 8]);
            memory.realloc(handler);
            expect(memory.length(handler)).toBe(16);
            expect(memory.byteSize(handler)).toBe(32);
            expect(memory.pick(handler)).toEqual(new Uint16Array([7, 8]));
        });

        it("limits realloc capacity using the element limit", () => {
            const memory = new Balloc(64, "32u");
            const handler = memory.alloc(8);
            memory.realloc(handler, 100);
            expect(memory.length(handler)).toBe(63);
            expect(memory.byteSize(handler)).toBe(252);
        });

        it("rejects reallocations that cannot increase capacity", () => {
            const memory = new Balloc(64, "8u");
            const handler = memory.alloc(8);
            for (const size of [0, 2, 8, NaN, Infinity]) expect(() => memory.realloc(handler, size)).toThrow(RangeError);
        });

        it("shrinks to the smallest power of two that holds occupied elements", () => {
            const memory = new Balloc(128, "32u");
            const handler = memory.alloc(64);
            memory.put(handler, [10, 20, 30]);
            memory.shrink(handler);
            expect(memory.length(handler)).toBe(4);
            expect(memory.byteSize(handler)).toBe(16);
            expect(memory.pick(handler)).toEqual(new Uint32Array([10, 20, 30]));
        });

        it("uses a minimum capacity of two elements when shrinking empty blocks", () => {
            const memory = new Balloc(128, "16u");
            const handler = memory.alloc(32);
            memory.shrink(handler);
            expect(memory.length(handler)).toBe(2);
            expect(memory.occupied(handler)).toBe(0);
        });

        it("does not fail when shrink cannot reduce an already minimal block", () => {
            const memory = new Balloc(64, "8u");
            const handler = memory.alloc(2);
            expect(() => memory.shrink(handler)).not.toThrow();
            expect(memory.length(handler)).toBe(2);
        });

        it("preserves handler identity through realloc and shrink", () => {
            const memory = new Balloc(128, "8u");
            const handler = memory.alloc(32);
            memory.put(handler, [1, 2, 3]);
            memory.realloc(handler, 40);
            memory.shrink(handler);
            expect(memory.occupied(handler)).toBe(3);
            expect(memory.pick(handler)).toEqual(new Uint8Array([1, 2, 3]));
            expect(Object.hasOwn(memory.bus, handler)).toBe(true);
        });

        it("rejects capacity changes while the block is borrowed", () => {
            const memory = new Balloc(128, "8u");
            const handler = memory.alloc(32);
            expect(() => memory.withView(handler, () => memory.realloc(handler))).toThrow(/borrowed/i);
            expect(() => memory.withView(handler, () => memory.shrink(handler))).toThrow(/borrowed/i);
        });
    });

    describe("handlers and lifetime", () => {
        it("free invalidates a handler permanently", () => {
            const memory = new Balloc(128, "8u");
            const handler = memory.alloc(8);
            memory.free(handler);
            expect(Object.hasOwn(memory.bus, handler)).toBe(false);
            expect(() => memory.pick(handler)).toThrow(/handle/i);
            expect(() => memory.free(handler)).toThrow(/handle/i);
        });

        it("does not free a borrowed block", () => {
            const memory = new Balloc(128, "8u");
            const handler = memory.alloc(8);
            expect(() => memory.withView(handler, () => memory.free(handler))).toThrow(/borrowed/i);
            expect(Object.hasOwn(memory.bus, handler)).toBe(true);
        });

        it("rejects invalid handlers consistently", () => {
            const memory = new Balloc(128, "8u");
            for (const handler of [0, -1, 1, NaN, "1", null]) {
                expect(() => memory.length(handler)).toThrow(/handle/i);
                expect(() => memory.occupied(handler)).toThrow(/handle/i);
                expect(() => memory.byteSize(handler)).toThrow(/handle/i);
            }
        });
    });

    describe("stack and queue", () => {
        it("push, peek and pop implement LIFO and maintain occupancy", () => {
            const memory = new Balloc(64, "32u");
            const handler = memory.alloc(16);
            expect(memory.pop(handler)).toBeUndefined();
            expect(memory.push(handler, 10)).toBe(true);
            expect(memory.push(handler, 20)).toBe(true);
            expect(memory.push(handler, 30)).toBe(true);
            expect(memory.peek(handler)).toBe(30);
            expect(memory.pop(handler)).toBe(30);
            expect(memory.pop(handler)).toBe(20);
            expect(memory.pop(handler)).toBe(10);
            expect(memory.pop(handler)).toBeUndefined();
            expect(memory.occupied(handler)).toBe(0);
        });

        it("does not push beyond capacity", () => {
            const memory = new Balloc(64, "8u");
            const handler = memory.alloc(2);
            expect(memory.push(handler, 1)).toBe(true);
            expect(memory.push(handler, 2)).toBe(true);
            expect(memory.push(handler, 3)).toBe(false);
            expect(memory.pick(handler)).toEqual(new Uint8Array([1, 2]));
        });

        it("nudge inserts at the head and preserves FIFO order", () => {
            const memory = new Balloc(64, "32u");
            const handler = memory.alloc(16);
            expect(memory.nudge(handler, 30)).toBe(true);
            expect(memory.nudge(handler, 20)).toBe(true);
            expect(memory.nudge(handler, 10)).toBe(true);
            expect(memory.head(handler)).toBe(10);
            expect(memory.pick(handler)).toEqual(new Uint32Array([10, 20, 30]));
            expect(memory.occupied(handler)).toBe(3);
        });

        it("does not nudge a full queue", () => {
            const memory = new Balloc(64, "8u");
            const handler = memory.alloc(2);
            memory.nudge(handler, 1);
            memory.nudge(handler, 2);
            expect(memory.nudge(handler, 3)).toBe(false);
            expect(memory.pick(handler)).toEqual(new Uint8Array([2, 1]));
            expect(memory.occupied(handler)).toBe(2);
        });

        it("pull removes the head, shifts elements and decrements occupancy", () => {
            const memory = new Balloc(64, "32u");
            const handler = memory.alloc(16);
            memory.put(handler, [10, 20, 30]);
            expect(memory.pull(handler)).toBe(10);
            expect(memory.pull(handler)).toBe(20);
            expect(memory.pull(handler)).toBe(30);
            expect(memory.pull(handler)).toBeUndefined();
            expect(memory.occupied(handler)).toBe(0);
        });
    });

    describe("element access and sequence operations", () => {
        it("put accepts arrays and typed arrays and pick returns an independent occupied copy", () => {
            const memory = new Balloc(128, "16u");
            const handler = memory.alloc(16);
            memory.put(handler, [10, 20, 30]);
            const picked = memory.pick(handler);
            expect(picked).toEqual(new Uint16Array([10, 20, 30]));
            picked[0] = 999;
            expect(memory.get(handler, 0)).toBe(10);
            memory.put(handler, new Uint16Array([4, 5]));
            expect(memory.pick(handler)).toEqual(new Uint16Array([4, 5, 30]));
            expect(memory.occupied(handler)).toBe(3);
        });

        it("rejects unsupported put input", () => {
            const memory = new Balloc(64, "8u");
            const handler = memory.alloc(8);
            for (const value of [null, undefined, 10, "abc", {}, new DataView(new ArrayBuffer(8))]) {
                expect(() => memory.put(handler, value)).toThrow(TypeError);
            }
        });

        it("get, set and has are restricted to occupied elements", () => {
            const memory = new Balloc(64, "32u");
            const handler = memory.alloc(16);
            memory.put(handler, [10, 20, 30]);
            expect(memory.get(handler, 0)).toBe(10);
            expect(memory.get(handler, 3)).toBeUndefined();
            expect(memory.set(handler, 1, 99)).toBe(true);
            expect(memory.set(handler, 3, 40)).toBe(false);
            expect(memory.has(handler, 99)).toBe(true);
            expect(memory.has(handler, 0)).toBe(false);
        });

        it("clear zeroes the storage and resets occupancy", () => {
            const memory = new Balloc(64, "8u");
            const handler = memory.alloc(8);
            memory.put(handler, [1, 2, 3]);
            memory.clear(handler);
            expect(memory.occupied(handler)).toBe(0);
            expect(memory.pick(handler)).toEqual(new Uint8Array());
            expect(memory.bus[handler].dataBus).toEqual(new Uint8Array(8));
        });

        it("clear accepts a fill value without marking slots occupied", () => {
            const memory = new Balloc(64, "8u");
            const handler = memory.alloc(4);
            memory.clear(handler, 7);
            expect(memory.occupied(handler)).toBe(0);
            expect(memory.bus[handler].dataBus).toEqual(new Uint8Array([7, 7, 7, 7]));
        });

        it("fill updates occupancy to include the filled interval", () => {
            const memory = new Balloc(64, "8u");
            const handler = memory.alloc(8);
            memory.fill(handler, 5, 2, 6);
            expect(memory.occupied(handler)).toBe(6);
            expect(memory.pick(handler)).toEqual(new Uint8Array([0, 0, 5, 5, 5, 5]));
        });

        it("fill rejects invalid ranges", () => {
            const memory = new Balloc(64, "8u");
            const handler = memory.alloc(8);
            for (const [start, end] of [[-1, 2], [0, 9], [5, 4], [0, -1], [1.5, 3]]) {
                expect(() => memory.fill(handler, 1, start, end)).toThrow(RangeError);
            }
        });

        it("fillAll fills and occupies the complete capacity", () => {
            const memory = new Balloc(64, "16u");
            const handler = memory.alloc(8);
            memory.fillAll(handler, 1234);
            expect(memory.occupied(handler)).toBe(memory.length(handler));
            expect(memory.pick(handler)).toEqual(new Uint16Array([1234, 1234, 1234, 1234, 1234, 1234, 1234, 1234]));
        });

        it("indexOf and lastIndexOf search only occupied values", () => {
            const memory = new Balloc(64, "8u");
            const handler = memory.alloc(8);
            memory.put(handler, [1, 2, 3, 2]);
            expect(memory.indexOf(handler, 2)).toBe(1);
            expect(memory.lastIndexOf(handler, 2)).toBe(3);
            expect(memory.indexOf(handler, 0)).toBe(-1);
        });

        it("indexOf and lastIndexOf preserve BigInt typed-array semantics", () => {
            const memory = new Balloc(64, "64i");
            const handler = memory.alloc(32);
            memory.put(handler, [1n, 2n, 1n]);
            expect(memory.indexOf(handler, 1n)).toBe(0);
            expect(memory.lastIndexOf(handler, 1n)).toBe(2);
        });
    });

    describe("operations between blocks", () => {
        it("copy limits transfer by source occupancy and destination capacity", () => {
            const memory = new Balloc(128, "8u");
            const source = memory.alloc(8);
            const target = memory.alloc(2);
            memory.put(source, [1, 2, 3, 4]);
            memory.copy(source, target);
            expect(memory.pick(target)).toEqual(new Uint8Array([1, 2]));
            expect(memory.occupied(target)).toBe(2);
        });

        it("copy honors an explicit element limit", () => {
            const memory = new Balloc(128, "8u");
            const source = memory.alloc(8);
            const target = memory.alloc(8);
            memory.put(source, [1, 2, 3, 4]);
            memory.copy(source, target, 2);
            expect(memory.pick(target)).toEqual(new Uint8Array([1, 2]));
            expect(memory.occupied(target)).toBe(2);
        });

        it("copy rejects invalid slot counts without corrupting occupancy", () => {
            const memory = new Balloc(128, "8u");
            const source = memory.alloc(8);
            const target = memory.alloc(8);
            memory.put(source, [1, 2]);
            for (const slots of [-1, 1.5, NaN, Infinity]) expect(() => memory.copy(source, target, slots)).toThrow(RangeError);
            expect(memory.occupied(target)).toBe(0);
        });

        it("append concatenates source values into available target capacity", () => {
            const memory = new Balloc(128, "8u");
            const target = memory.alloc(8);
            const source = memory.alloc(8);
            memory.put(target, [1, 2]);
            memory.put(source, [3, 4, 5]);
            expect(memory.append(target, source)).toBe(3);
            expect(memory.pick(target)).toEqual(new Uint8Array([1, 2, 3, 4, 5]));
        });

        it("copyWithin handles overlapping ranges", () => {
            const memory = new Balloc(64, "8u");
            const handler = memory.alloc(8);
            memory.put(handler, [1, 2, 3, 4, 5]);
            memory.copyWithin(handler, 1, 0, 4);
            expect(memory.pick(handler)).toEqual(new Uint8Array([1, 1, 2, 3, 4]));
        });

        it("copyWithin rejects non-finite indices without corrupting occupancy", () => {
            const memory = new Balloc(64, "8u");
            const handler = memory.alloc(8);
            memory.put(handler, [1, 2, 3]);
            expect(() => memory.copyWithin(handler, NaN, 0, 1)).toThrow(RangeError);
            expect(() => memory.copyWithin(handler, 0, 0, Infinity)).toThrow(RangeError);
            expect(memory.occupied(handler)).toBe(3);
            expect(memory.pick(handler)).toEqual(new Uint8Array([1, 2, 3]));
        });

        it("clone preserves element capacity, type, occupancy and contents independently", () => {
            const memory = new Balloc(128);
            const original = memory.alloc(16, "32u");
            memory.put(original, [10, 20, 30]);
            const clone = memory.clone(original);
            expect(clone).not.toBe(original);
            expect(memory.byteSize(clone)).toBe(memory.byteSize(original));
            expect(memory.length(clone)).toBe(memory.length(original));
            expect(memory.occupied(clone)).toBe(memory.occupied(original));
            expect(memory.pick(clone)).toEqual(memory.pick(original));
            memory.set(clone, 0, 99);
            expect(memory.get(original, 0)).toBe(10);
        });

        it("swap exchanges block payloads while preserving handler identifiers", () => {
            const memory = new Balloc(128, "8u");
            const a = memory.alloc(4);
            const b = memory.alloc(8);
            memory.put(a, [1, 2]);
            memory.put(b, [7, 8, 9]);
            memory.swap(a, b);
            expect(memory.pick(a)).toEqual(new Uint8Array([7, 8, 9]));
            expect(memory.pick(b)).toEqual(new Uint8Array([1, 2]));
            expect(memory.length(a)).toBe(8);
            expect(memory.length(b)).toBe(4);
        });
    });

    describe("capacity state", () => {
        it("isFull tracks occupancy after push, pop, clear and realloc", () => {
            const memory = new Balloc(64, "8u");
            const handler = memory.alloc(2);
            expect(memory.isFull(handler)).toBe(false);
            memory.push(handler, 1);
            memory.push(handler, 2);
            expect(memory.isFull(handler)).toBe(true);
            memory.pop(handler);
            expect(memory.isFull(handler)).toBe(false);
            memory.fillAll(handler, 7);
            expect(memory.isFull(handler)).toBe(true);
            memory.clear(handler);
            expect(memory.isFull(handler)).toBe(false);
            memory.realloc(handler, 4);
            expect(memory.isFull(handler)).toBe(false);
        });
    });

    describe("views and borrowing", () => {
        it("provides a direct typed view restricted to occupied elements", () => {
            const memory = new Balloc(64, "32u");
            const handler = memory.alloc(16);
            memory.put(handler, [1, 2, 3]);
            memory.withView(handler, view => {
                expect(view).toBeInstanceOf(Uint32Array);
                expect(view).toEqual(new Uint32Array([1, 2, 3]));
                view[1] = 99;
            });
            expect(memory.get(handler, 1)).toBe(99);
        });

        it("returns the callback result and releases the borrow", () => {
            const memory = new Balloc(64, "8u");
            const handler = memory.alloc(8);
            memory.put(handler, [1]);
            expect(memory.withView(handler, view => view[0] + 10)).toBe(11);
            expect(() => memory.realloc(handler)).not.toThrow();
        });

        it("releases the borrow when the callback throws", () => {
            const memory = new Balloc(64, "8u");
            const handler = memory.alloc(8);
            expect(() => memory.withView(handler, () => { throw new Error("callback failure"); })).toThrow("callback failure");
            expect(() => memory.realloc(handler)).not.toThrow();
        });

        it("rejects invalid callbacks, duplicate handlers and nested borrowing", () => {
            const memory = new Balloc(64, "8u");
            const handler = memory.alloc(8);
            expect(() => memory.withView(handler, 1)).toThrow(TypeError);
            expect(() => memory.withView(handler, handler, () => {})).toThrow(/duplicate/i);
            expect(() => memory.withView(handler, () => memory.withView(handler, () => {}))).toThrow(/borrowed/i);
        });

        it("allows read access during borrowing but blocks mutation", () => {
            const memory = new Balloc(64, "8u");
            const handler = memory.alloc(8);
            memory.put(handler, [1, 2]);
            memory.withView(handler, view => {
                expect(memory.get(handler, 0)).toBe(1);
                expect(memory.pick(handler)).toEqual(new Uint8Array([1, 2]));
                expect(() => memory.push(handler, 3)).toThrow(/borrowed/i);
                expect(() => memory.set(handler, 0, 9)).toThrow(/borrowed/i);
                expect(() => memory.free(handler)).toThrow(/borrowed/i);
            });
        });

        it("borrows multiple distinct blocks and releases all locks", () => {
            const memory = new Balloc(128, "8u");
            const a = memory.alloc(8);
            const b = memory.alloc(8);
            memory.put(a, [1]);
            memory.put(b, [2]);
            memory.withView(a, b, (viewA, viewB) => {
                viewA[0] = 10;
                viewB[0] = 20;
            });
            expect(memory.get(a, 0)).toBe(10);
            expect(memory.get(b, 0)).toBe(20);
            expect(() => memory.realloc(a)).not.toThrow();
            expect(() => memory.realloc(b)).not.toThrow();
        });

        it("releases earlier locks if a later handler is invalid", () => {
            const memory = new Balloc(64, "8u");
            const valid = memory.alloc(8);
            expect(() => memory.withView(valid, 999, () => {})).toThrow(/handle/i);
            expect(() => memory.realloc(valid)).not.toThrow();
        });
    });

    describe("serialization and adapters", () => {
        it("dump and load preserve type, capacity, occupancy and values", () => {
            const source = new Balloc(128);
            const original = source.alloc(32, "16u");
            source.put(original, [100, 200, 300]);
            const serialized = source.dump(original);
            const target = new Balloc(128);
            const restored = target.load(serialized);
            expect(target.bus[restored].dataBus).toBeInstanceOf(Uint16Array);
            expect(target.byteSize(restored)).toBe(64);
            expect(target.length(restored)).toBe(32);
            expect(target.occupied(restored)).toBe(3);
            expect(target.pick(restored)).toEqual(new Uint16Array([100, 200, 300]));
        });

        it("restores serialized data from an ArrayBuffer", () => {
            const source = new Balloc(128, "32u");
            const handler = source.alloc(16);
            source.put(handler, [1, 2]);
            const serialized = source.dump(handler);
            const buffer = serialized.buffer.slice(serialized.byteOffset, serialized.byteOffset + serialized.byteLength);
            const target = new Balloc(128, "32u");
            expect(target.pick(target.load(buffer))).toEqual(new Uint32Array([1, 2]));
        });

        it("rejects unsupported serialized input and bucket mismatches", () => {
            const memory = new Balloc(128, "8u");
            expect(() => memory.load({})).toThrow(TypeError);
            const other = new Balloc(128, "32u");
            const handler = other.alloc(8);
            const serialized = other.dump(handler);
            expect(() => memory.load(serialized)).toThrow(/load data/i);
        });

        it("loadData delegates to an adapter and returns its result", () => {
            const memory = new Balloc(64, "8u");
            const adapter = { load(allocator) {
                const handler = allocator.alloc(8);
                allocator.put(handler, [10, 20, 30]);
                return handler;
            }};
            const handler = memory.loadData(adapter);
            expect(memory.pick(handler)).toEqual(new Uint8Array([10, 20, 30]));
        });

        it("passes the allocator instance to the adapter and rejects invalid adapters", () => {
            const memory = new Balloc();
            const load = vi.fn(() => 123);
            expect(memory.loadData({ load })).toBe(123);
            expect(load).toHaveBeenCalledWith(memory);
            for (const adapter of [null, undefined, {}, { load: 1 }]) expect(() => memory.loadData(adapter)).toThrow(TypeError);
        });
    });

    describe("legacy API surface", () => {
        it("does not expose arena storage or handler recycling state", () => {
            const memory = new Balloc();
            expect(memory).not.toHaveProperty("dataBus");
            expect(memory).not.toHaveProperty("holes");
            expect(memory).not.toHaveProperty("recycle");
            expect(memory).not.toHaveProperty("dataPointer");
        });

        it("keeps legacy arena metrics explicitly unavailable", () => {
            const memory = new Balloc();
            expect(memory.recycleBytes).toBeUndefined();
            expect(memory.allocatedBytes).toBeUndefined();
            expect(memory.unallocatedBytes).toBeUndefined();
            expect(memory.fragmentationRatio).toBeUndefined();
        });
    });
});
