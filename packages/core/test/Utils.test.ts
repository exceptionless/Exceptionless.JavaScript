import { describe, expect, test, vi } from "vitest";

import {
  endsWith,
  getCookies,
  guid,
  isEmpty,
  isMatch,
  parseQueryString,
  parseVersion,
  prune,
  randomNumber,
  startsWith,
  stringify,
  toBoolean
} from "../src/Utils.js";

describe("Utils", () => {
  function getObjectWithInheritedProperties(): unknown {
    const Foo = function () {
      // @ts-expect-error TS2683
      this.a = "a";
    };

    const Bar = function () {
      // @ts-expect-error TS2683
      this.b = "b";
    };
    // @ts-expect-error TS7009
    Bar.prototype = new Foo();
    // @ts-expect-error TS7009
    return new Bar();
  }

  describe("prune", () => {
    test("circular reference", () => {
      type Circular = { property: string; circularRef?: Circular };
      const circular: Circular = {
        property: "string"
      };
      circular.circularRef = circular;

      const expected = {
        property: "string",
        circularRef: undefined
      };
      const actual = prune(circular);
      expect(actual).toStrictEqual(expected);
    });

    test("circular array reference", () => {
      type Circular = { property: string; circularRef?: Circular; list?: Circular[] };
      const circular: Circular = {
        property: "string"
      };
      circular.circularRef = circular;
      circular.list = [circular];

      const expected = {
        property: "string",
        circularRef: undefined,
        list: [undefined]
      };
      const actual = prune(circular);
      expect(actual).toStrictEqual(expected);
    });

    test("array reference keeps shared object references", () => {
      type PropertyObject = { property: string };
      const propObject: PropertyObject = {
        property: "string"
      };

      const expected = [
        {
          property: "string"
        },
        {
          property: "string"
        }
      ];
      const actual = prune([propObject, propObject]);
      expect(actual).toStrictEqual(expected);
    });

    test("should keep shared object references that are not circular", () => {
      const shared = {
        property: "string"
      };
      expect(
        prune({
          a: shared,
          b: shared,
          list: [shared]
        })
      ).toStrictEqual({
        a: {
          property: "string"
        },
        b: {
          property: "string"
        },
        list: [
          {
            property: "string"
          }
        ]
      });
    });

    test("should prune arrays that contain themselves", () => {
      const list: unknown[] = ["string"];
      list.push(list);
      expect(prune(list)).toStrictEqual(["string", undefined]);
    });

    test("should prune errors that reference themselves", () => {
      const error = new Error("error") as Error & { self?: Error; nested?: { error: Error } };
      error.self = error;
      error.nested = {
        error
      };

      expect(prune(error, 3)).toStrictEqual({
        stack: error.stack,
        message: "error",
        self: undefined,
        nested: {
          error: undefined
        }
      });
    });

    test("should drop a property whose getter throws and keep the rest", () => {
      const value = {
        name: "value",
        get broken(): string {
          throw new Error("getter failed");
        },
        nested: {
          ok: true
        }
      };

      expect(prune(value)).toStrictEqual({
        name: "value",
        broken: undefined,
        nested: {
          ok: true
        }
      });
    });

    test("should drop a value whose toJSON throws and keep the rest", () => {
      const value = {
        name: "value",
        broken: {
          toJSON(): unknown {
            throw new Error("toJSON failed");
          }
        }
      };

      expect(prune(value)).toStrictEqual({
        name: "value",
        broken: undefined
      });
    });

    test("should drop a revoked proxy and keep the rest", () => {
      const { proxy, revoke } = Proxy.revocable(
        {
          secret: "value"
        },
        {}
      );
      revoke();

      expect(
        prune({
          name: "value",
          proxy,
          list: [proxy]
        })
      ).toStrictEqual({
        name: "value",
        proxy: undefined,
        list: [undefined]
      });
    });

    test("should stop toJSON chains that never end", () => {
      const self = {
        name: "self",
        toJSON(): unknown {
          return self;
        }
      };

      let calls = 0;
      const createChain = (): unknown => ({
        toJSON(): unknown {
          calls++;
          return createChain();
        }
      });

      expect(
        prune({
          name: "value",
          self
        })
      ).toStrictEqual({
        name: "value",
        self: undefined
      });
      expect(
        prune(
          {
            name: "value",
            chain: createChain()
          },
          5
        )
      ).toStrictEqual({
        name: "value",
        chain: undefined
      });
      expect(calls).toBeLessThanOrEqual(5);
    });

    test("array cloned no object references", () => {
      const expected = [
        {
          property: "string"
        },
        {
          property: "string"
        }
      ];
      const actual = prune([
        {
          property: "string"
        },
        {
          property: "string"
        }
      ]);
      expect(actual).toStrictEqual(expected);
    });

    describe("should prune data types", () => {
      // NOTE: we do not have coverage for globalThis.

      const primitiveValues = {
        undefined: undefined,
        null: null,
        string: "string",
        number: 1,
        Infinity: Infinity,
        "-Infinity": -Infinity,
        NaN: NaN,
        boolean: true
      };

      Object.entries(primitiveValues).forEach(([key, value]) => {
        test(`for ${key}`, () => {
          const actual = prune(value, 1);
          const expected = value;
          expect(actual).toBe(expected);
        });
      });

      const typedArrayValues = {
        Int8Array: new Int8Array([1]),
        Uint8Array: new Uint8Array([1]),
        Uint8ClampedArray: new Uint8ClampedArray([1]),
        Int16Array: new Int16Array([1]),
        Uint16Array: new Uint16Array([1]),
        Int32Array: new Int32Array([1]),
        Uint32Array: new Uint32Array([1]),
        Float32Array: new Float32Array([1]),
        Float64Array: new Float64Array([1])
      };

      Object.entries(typedArrayValues).forEach(([key, value]) => {
        test(`for ${key}`, () => {
          const actual = prune(value, 1);
          expect(Array.isArray(actual)).toBe(true);
          expect(actual).toHaveLength(1);
          expect(actual).toContain(1);
        });
      });

      const bigIntTypedArrayValues = {
        BigInt64Array: new BigInt64Array([1n]),
        BigUint64Array: new BigUint64Array([1n])
      };

      Object.entries(bigIntTypedArrayValues).forEach(([key, value]) => {
        test(`for ${key}`, () => {
          const actual = prune(value, 1);
          expect(Array.isArray(actual)).toBe(true);
          expect(actual).toHaveLength(1);
          expect(actual).toContain("1n");
        });
      });

      // NOTE: Buffer could be supported as it specifies a toJSON method
      const unsupportedValues = {
        "Async Generator": (async function* () {
          await Promise.resolve(1);
          yield 1;
        })(),
        ArrayBuffer: new ArrayBuffer(1),
        Buffer: Buffer.from("buffer"),
        DataView: new DataView(new ArrayBuffer(1)),
        function: () => {
          return undefined;
        },
        Generator: (function* () {
          yield 1;
        })(),
        Promise: Promise.resolve(1)
      };

      Object.entries(unsupportedValues).forEach(([key, value]) => {
        test(`for ${key}`, () => {
          const actual = prune(value, 1);
          expect(actual).toBeUndefined();
        });
      });

      test("for Array", () => {
        const expected = [
          {
            a: undefined
          },
          [undefined],
          1
        ];
        const actual = prune(
          [
            {
              a: {
                b: 2
              }
            },
            [[]],
            1
          ],
          1
        );
        expect(actual).toStrictEqual(expected);
      });

      test("for BigInt", () => {
        const expected = "1n";
        const actual = prune(BigInt(1), 1);
        expect(actual).toStrictEqual(expected);
      });

      test("for Date", () => {
        const date = new Date();
        const actual = prune(date, 1);
        expect(actual).toStrictEqual(date);
      });

      test("for Error", () => {
        const error = new Error("error");
        const expected = {
          message: error.message,
          stack: error.stack
        };
        const actual = prune(error, 1);
        expect(actual).toStrictEqual(expected);
      });

      test("for Map", () => {
        const expected = {
          "123": 123,
          "[object Object]": {
            a2: undefined,
            b2: 1
          },
          "string key": "string key",
          symbol: ["symbol key"]
        };

        const actual = prune(
          new Map<unknown, unknown>([
            // NOTE: this value is lost due to being converted to ["[object Object]", { a: { b: 2 }, b: 1 }]
            [
              {
                id: 1
              },
              {
                a: {
                  b: 2
                },
                b: 1
              }
            ],
            [
              {
                id: 2
              },
              {
                a2: {
                  b2: 2
                },
                b2: 1
              }
            ],
            ["string key", "string key"],
            [123, 123],
            [Symbol("symbol"), ["symbol key"]]
          ]),
          2
        );

        expect(actual).toStrictEqual(expected);
      });

      test("for Object", () => {
        const expected = {
          a: undefined,
          b: 1
        };
        const actual = prune(
          {
            a: {
              b: 2
            },
            b: 1
          },
          1
        );
        expect(actual).toStrictEqual(expected);
      });

      test("for RegExp", () => {
        const expected = "/regex/";
        const actual = prune(/regex/, 1);
        expect(actual).toStrictEqual(expected);
      });

      test("for Set", () => {
        const expected = [
          {
            a: undefined,
            b: 1
          },
          1
        ];
        const actual = prune(
          new Set([
            {
              a: {
                b: 2
              },
              b: 1
            },
            1
          ]),
          1
        );
        expect(actual).toStrictEqual(expected);
      });

      test("for Symbol", () => {
        const expected = "symbol";
        const actual = prune(Symbol("symbol"), 1);
        expect(actual).toStrictEqual(expected);
      });

      test("for WeakMap", () => {
        const actual = prune(
          new WeakMap([
            [
              {},
              {
                a: {
                  b: 2
                }
              }
            ]
          ]),
          2
        );
        expect(actual).toBeUndefined();
      });

      test("for WeakSet", () => {
        const actual = prune(
          new WeakSet([
            {
              a: {
                b: 2
              }
            }
          ]),
          2
        );
        expect(actual).toBeUndefined();
      });

      test("should handle toJSON", () => {
        const expected = {
          test: "test"
        };
        const actual = prune({
          number: 1,
          toJSON() {
            return {
              test: "test"
            };
          }
        });

        expect(actual).toStrictEqual(expected);
      });
    });

    test("should respect maxDepth", () => {
      const value = {
        ao: {
          bo: {
            cn: 1,
            co: {
              do: {}
            }
          },
          ba: [
            {
              cn: 1,
              co: {
                do: {}
              }
            }
          ],
          bn: 1
        }
      };

      expect(prune(value, 1)).toStrictEqual({
        ao: undefined
      });
      expect(prune(value, 2)).toStrictEqual({
        ao: {
          bo: undefined,
          ba: undefined,
          bn: 1
        }
      });
      expect(prune(value, 3)).toStrictEqual({
        ao: {
          bo: {
            cn: 1,
            co: undefined
          },
          ba: [
            {
              cn: 1,
              co: undefined
            }
          ],
          bn: 1
        }
      });
      expect(prune(value, 4)).toStrictEqual({
        ao: {
          bo: {
            cn: 1,
            co: {
              do: undefined
            }
          },
          ba: [
            {
              cn: 1,
              co: {
                do: undefined
              }
            }
          ],
          bn: 1
        }
      });
      expect(prune(value, 5)).toStrictEqual({
        ao: {
          bo: {
            cn: 1,
            co: {
              do: {}
            }
          },
          ba: [
            {
              cn: 1,
              co: {
                do: {}
              }
            }
          ],
          bn: 1
        }
      });
    });

    test("should prune inherited properties", () => {
      const expected = {
        a: "a",
        b: "b"
      };

      const actual = prune(getObjectWithInheritedProperties(), 1);
      expect(actual).toStrictEqual(expected);
    });
  });

  describe("stringify", () => {
    test("event error", () => {
      const error = {
        type: "error",
        data: {
          "@error": {
            type: "Error",
            message: "string error message",
            stack_trace: [
              {
                name: "throwStringErrorImpl",
                parameters: [],
                file_name: "http://localhost/index.js",
                line_number: 22,
                column: 9
              },
              {
                name: "throwStringError",
                parameters: [],
                file_name: "http://localhost/index.js",
                line_number: 10,
                column: 10
              },
              {
                name: "HTMLButtonElement.onclick",
                parameters: [],
                file_name: "http://localhost/",
                line_number: 22,
                column: 10
              }
            ]
          },
          "@submission_method": "onerror"
        },
        tags: []
      };

      expect(stringify(error)).toBe(JSON.stringify(error));
    });

    test("circular reference", () => {
      type Circular = { property: string; circularRef?: Circular };
      const circular: Circular = {
        property: "string"
      };
      circular.circularRef = circular;

      const expected = JSON.stringify({
        property: "string",
        circularRef: undefined
      });
      const actual = stringify(circular);
      expect(actual).toStrictEqual(expected);
    });

    test("circular array reference", () => {
      type Circular = { property: string; circularRef?: Circular; list?: Circular[] };
      const circular: Circular = {
        property: "string"
      };
      circular.circularRef = circular;
      circular.list = [circular];

      const expected = JSON.stringify({
        property: "string",
        circularRef: undefined,
        list: [undefined]
      });
      const actual = stringify(circular);
      expect(actual).toStrictEqual(expected);
    });

    describe("should serialize data types", () => {
      const primitiveValues = {
        undefined: undefined,
        null: null,
        string: "string",
        number: 1,
        Infinity: Infinity,
        "-Infinity": -Infinity,
        NaN: NaN,
        boolean: true
      };

      Object.entries(primitiveValues).forEach(([key, value]) => {
        test(`for ${key}`, () => {
          const actual = stringify(value, [], 1);
          const expected = JSON.stringify(value);
          expect(actual).toStrictEqual(expected);
        });
      });

      const typedArrayValues = {
        Int8Array: new Int8Array([1]),
        Uint8Array: new Uint8Array([1]),
        Uint8ClampedArray: new Uint8ClampedArray([1]),
        Int16Array: new Int16Array([1]),
        Uint16Array: new Uint16Array([1]),
        Int32Array: new Int32Array([1]),
        Uint32Array: new Uint32Array([1]),
        Float32Array: new Float32Array([1]),
        Float64Array: new Float64Array([1])
      };

      Object.entries(typedArrayValues).forEach(([key, value]) => {
        test(`for ${key}`, () => {
          const actual = stringify(value, [], 1);
          const expected = JSON.stringify([1]);
          expect(actual).toStrictEqual(expected);
        });
      });

      const bigIntTypedArrayValues = {
        BigInt64Array: new BigInt64Array([1n]),
        BigUint64Array: new BigUint64Array([1n])
      };

      Object.entries(bigIntTypedArrayValues).forEach(([key, value]) => {
        test(`for ${key}`, () => {
          const actual = stringify(value, [], 1);
          const expected = JSON.stringify(["1n"]);
          expect(actual).toStrictEqual(expected);
        });
      });

      // NOTE: Buffer could be supported as it specifies a toJSON method
      const unsupportedValues = {
        "Async Generator": (async function* () {
          await Promise.resolve(1);
          yield 1;
        })(),
        ArrayBuffer: new ArrayBuffer(1),
        Buffer: Buffer.from("buffer"),
        DataView: new DataView(new ArrayBuffer(1)),
        function: () => {
          return undefined;
        },
        Generator: (function* () {
          yield 1;
        })(),
        Promise: Promise.resolve(1)
      };

      Object.entries(unsupportedValues).forEach(([key, value]) => {
        test(`for ${key}`, () => {
          const actual = stringify(value, [], 1);
          expect(actual).toBeUndefined();
        });
      });

      test("for Array", () => {
        const expected = JSON.stringify([
          {
            a: undefined
          },
          [undefined],
          1
        ]);
        const actual = stringify(
          [
            {
              a: {
                b: 2
              }
            },
            [[]],
            1
          ],
          [],
          1
        );
        expect(actual).toStrictEqual(expected);
      });

      test("for BigInt", () => {
        const expected = JSON.stringify("1n");
        const actual = stringify(BigInt(1), [], 1);
        expect(actual).toStrictEqual(expected);
      });

      test("for Date", () => {
        const date = new Date();
        const expected = JSON.stringify(date);
        const actual = stringify(date, [], 1);
        expect(actual).toStrictEqual(expected);
      });

      test("for Error", () => {
        const error = new Error("error");
        const expected = JSON.stringify({
          stack: error.stack,
          message: error.message
        });
        const actual = stringify(error, [], 1);
        expect(actual).toStrictEqual(expected);
      });

      test("for Map", () => {
        const expected = JSON.stringify({
          "123": 123,
          "[object Object]": {
            a2: undefined,
            b2: 1
          },
          "string key": "string key",
          symbol: ["symbol key"]
        });

        const actual = stringify(
          new Map<unknown, unknown>([
            // NOTE: this value is lost due to being converted to ["[object Object]", { a: { b: 2 }, b: 1 }]
            [
              {
                id: 1
              },
              {
                a: {
                  b: 2
                },
                b: 1
              }
            ],
            [
              {
                id: 2
              },
              {
                a2: {
                  b2: 2
                },
                b2: 1
              }
            ],
            ["string key", "string key"],
            [123, 123],
            [Symbol("symbol"), ["symbol key"]]
          ]),
          [],
          2
        );

        expect(actual).toStrictEqual(expected);
      });

      test("for Object", () => {
        const expected = JSON.stringify({
          a: undefined,
          b: 1
        });
        const actual = stringify(
          {
            a: {
              b: 2
            },
            b: 1
          },
          [],
          1
        );
        expect(actual).toStrictEqual(expected);
      });

      test("for RegExp", () => {
        const expected = JSON.stringify("/regex/");
        const actual = stringify(/regex/, [], 1);
        expect(actual).toStrictEqual(expected);
      });

      test("for Set", () => {
        const expected = JSON.stringify([
          {
            a: undefined,
            b: 1
          },
          1
        ]);
        const actual = stringify(
          new Set([
            {
              a: {
                b: 2
              },
              b: 1
            },
            1
          ]),
          [],
          1
        );
        expect(actual).toStrictEqual(expected);
      });

      test("for Symbol", () => {
        const expected = JSON.stringify("symbol");
        const actual = stringify(Symbol("symbol"), [], 1);
        expect(actual).toStrictEqual(expected);
      });

      test("for WeakMap", () => {
        const actual = stringify(
          new WeakMap([
            [
              {},
              {
                a: {
                  b: 2
                }
              }
            ]
          ]),
          [],
          2
        );
        expect(actual).toBeUndefined();
      });

      test("for WeakSet", () => {
        const actual = stringify(
          new WeakSet([
            {
              a: {
                b: 2
              }
            }
          ]),
          [],
          2
        );
        expect(actual).toBeUndefined();
      });
    });

    test("should handle toJSON", () => {
      const value = {
        number: 1,
        toJSON() {
          return {
            test: "test"
          };
        }
      };

      const expected = JSON.stringify(value);
      const actual = stringify(value);
      expect(actual).toStrictEqual(expected);
    });

    test("should respect maxDepth", () => {
      const value = {
        ao: {
          bo: {
            cn: 1,
            co: {
              do: {}
            }
          },
          ba: [
            {
              cn: 1,
              co: {
                do: {}
              }
            }
          ],
          bn: 1
        }
      };

      expect(stringify(value, [], 1)).toStrictEqual(
        JSON.stringify({
          ao: undefined
        })
      );
      expect(stringify(value, [], 2)).toStrictEqual(
        JSON.stringify({
          ao: {
            bo: undefined,
            ba: undefined,
            bn: 1
          }
        })
      );
      expect(stringify(value, [], 3)).toStrictEqual(
        JSON.stringify({
          ao: {
            bo: {
              cn: 1,
              co: undefined
            },
            ba: [
              {
                cn: 1,
                co: undefined
              }
            ],
            bn: 1
          }
        })
      );
      expect(stringify(value, [], 4)).toStrictEqual(
        JSON.stringify({
          ao: {
            bo: {
              cn: 1,
              co: {
                do: undefined
              }
            },
            ba: [
              {
                cn: 1,
                co: {
                  do: undefined
                }
              }
            ],
            bn: 1
          }
        })
      );
      expect(stringify(value, [], 5)).toStrictEqual(
        JSON.stringify({
          ao: {
            bo: {
              cn: 1,
              co: {
                do: {}
              }
            },
            ba: [
              {
                cn: 1,
                co: {
                  do: {}
                }
              }
            ],
            bn: 1
          }
        })
      );
    });

    test("should serialize inherited properties", () => {
      const expected = {
        a: "a",
        b: "b"
      };

      const actual = JSON.parse(stringify(getObjectWithInheritedProperties()) as string) as unknown;
      expect(actual).toEqual(expected);
    });

    describe("with exclude pattern", () => {
      const user = {
        id: 1,
        name: "Blake",
        password: "123456",
        passwordResetToken: "a reset token",
        myPassword: "123456",
        myPasswordValue: "123456",
        customValue: "Password",
        value: {
          Password: "123456"
        }
      };

      test("pAssword", () => {
        expect(stringify(user, ["pAssword"])).toBe(
          JSON.stringify({
            id: 1,
            name: "Blake",
            passwordResetToken: "a reset token",
            myPassword: "123456",
            myPasswordValue: "123456",
            customValue: "Password",
            value: {}
          })
        );
      });

      test("*password", () => {
        expect(stringify(user, ["*password"])).toBe(
          JSON.stringify({
            id: 1,
            name: "Blake",
            passwordResetToken: "a reset token",
            myPasswordValue: "123456",
            customValue: "Password",
            value: {}
          })
        );
      });

      test("password*", () => {
        expect(stringify(user, ["password*"])).toBe(
          JSON.stringify({
            id: 1,
            name: "Blake",
            myPassword: "123456",
            myPasswordValue: "123456",
            customValue: "Password",
            value: {}
          })
        );
      });

      test("*password*", () => {
        expect(stringify(user, ["*password*"])).toBe(
          JSON.stringify({
            id: 1,
            name: "Blake",
            customValue: "Password",
            value: {}
          })
        );
      });

      test("*Password*", () => {
        expect(stringify(user, ["*Password*"])).toBe(
          JSON.stringify({
            id: 1,
            name: "Blake",
            customValue: "Password",
            value: {}
          })
        );
      });

      test("*Address", () => {
        const event = {
          type: "usage",
          source: "about"
        };
        expect(stringify(event, ["*Address"])).toBe(JSON.stringify(event));
      });
    });
  });

  describe("stringify unsafe values", () => {
    test("should serialize an error with a throwing getter", () => {
      const error = new Error("error");
      Object.defineProperty(error, "details", {
        enumerable: true,
        get(): string {
          throw new Error("getter failed");
        }
      });

      expect(stringify(error, ["stack"])).toBe(
        JSON.stringify({
          message: "error"
        })
      );
    });

    test("should keep healthy array elements when one index getter throws", () => {
      const array = [1, 2, 3];
      Object.defineProperty(array, 1, {
        enumerable: true,
        get(): number {
          throw new Error("getter failed");
        }
      });

      expect(
        stringify({
          array
        })
      ).toBe(
        JSON.stringify({
          array: [1, null, 3]
        })
      );
    });

    test("should drop a date whose toJSON throws", () => {
      const date = new Date(0);
      date.toJSON = () => {
        throw new Error("toJSON failed");
      };

      expect(
        stringify({
          ok: true,
          date
        })
      ).toBe(
        JSON.stringify({
          ok: true
        })
      );
    });

    test("should serialize a revoked proxy as undefined", () => {
      const { proxy, revoke } = Proxy.revocable({}, {});
      revoke();

      expect(
        stringify({
          proxy,
          name: "value"
        })
      ).toBe(
        JSON.stringify({
          name: "value"
        })
      );
    });
  });

  describe("parseQueryString", () => {
    test("should decode keys and values", () => {
      expect(parseQueryString("first%20name=Blake%20N&empty=")).toStrictEqual({
        "first name": "Blake N",
        empty: ""
      });
    });

    test("should keep malformed percent encoding instead of throwing", () => {
      expect(parseQueryString("discount=100%&code=%E0%A4%A&ok=yes")).toStrictEqual({
        discount: "100%",
        code: "%E0%A4%A",
        ok: "yes"
      });
    });

    test("should only split on the first equals sign", () => {
      expect(parseQueryString("token=abc==&expr=a=b")).toStrictEqual({
        token: "abc==",
        expr: "a=b"
      });
    });

    test("should use an empty string for a key without a value", () => {
      expect(parseQueryString("flag&other=1")).toStrictEqual({
        flag: "",
        other: "1"
      });
    });

    test("should skip empty keys", () => {
      expect(parseQueryString("&=value&a=1&&")).toStrictEqual({
        a: "1"
      });
    });

    test("should match exclusions against the decoded key", () => {
      expect(parseQueryString("pass%77ord=secret&user=blake", ["password"])).toStrictEqual({
        user: "blake"
      });
    });
  });

  describe("getCookies", () => {
    test("should keep equals signs in cookie values", () => {
      expect(getCookies("session=abc123==; theme=dark")).toStrictEqual({
        session: "abc123==",
        theme: "dark"
      });
    });

    test("should decode cookie values and keep malformed encoding", () => {
      expect(getCookies("name=Blake%20N; discount=100%")).toStrictEqual({
        name: "Blake N",
        discount: "100%"
      });
    });

    test("should match exclusions against the decoded name", () => {
      expect(getCookies("pass%77ord=secret; user=blake", ["password"])).toStrictEqual({
        user: "blake"
      });
    });

    test("should return null when there are no cookies", () => {
      expect(getCookies("")).toBeNull();
    });
  });

  test("should parse version from url", () => {
    expect(parseVersion("https://code.jquery.com/jquery-2.1.3.js")).toBe("2.1.3");
    expect(parseVersion("//maxcdn.bootstrapcdn.com/bootstrap/3.3.4/css/bootstrap.min.css")).toBe("3.3.4");
    expect(parseVersion("https://cdnjs.cloudflare.com/ajax/libs/1140/2.0/1140.css")).toBe("2.0");
    expect(parseVersion("https://cdnjs.cloudflare.com/ajax/libs/Base64/0.3.0/base64.min.js")).toBe("0.3.0");
    expect(parseVersion("https://cdnjs.cloudflare.com/ajax/libs/angular-google-maps/2.1.0-X.10/angular-google-maps.min.js")).toBe("2.1.0-X.10");
    expect(parseVersion("https://cdnjs.cloudflare.com/ajax/libs/swagger-ui/2.1.8-M1/swagger-ui.min.js")).toBe("2.1.8-M1");
    expect(parseVersion("https://cdnjs.cloudflare.com/BLAH/BLAH.min.js")).toBeNull();
  });

  test("should parse semantic version labels without regex backtracking", () => {
    expect(parseVersion("release/v1.2.3-rc.1+build.5/index.js")).toBe("v1.2.3-rc.1+build.5");
    expect(parseVersion("release-1.2.3-.js")).toBe("1.2.3");
    expect(parseVersion("1.2.3-")).toBe("1.2.3");
    expect(parseVersion("1.2.3+")).toBe("1.2.3");
    expect(parseVersion("1.2.3-rc.")).toBe("1.2.3-rc");
    expect(parseVersion("1.2.3-rc.1+build.")).toBe("1.2.3-rc.1+build");
  });

  test("should generate guids without Math.random", () => {
    const mathRandomSpy = vi.spyOn(Math, "random").mockImplementation(() => {
      throw new Error("Math.random should not be used");
    });

    try {
      expect(guid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    } finally {
      mathRandomSpy.mockRestore();
    }
  });

  test("should generate random numbers without Math.random", () => {
    const mathRandomSpy = vi.spyOn(Math, "random").mockImplementation(() => {
      throw new Error("Math.random should not be used");
    });

    try {
      const value = randomNumber();
      expect(Number.isSafeInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(9007199254740992);
    } finally {
      mathRandomSpy.mockRestore();
    }
  });

  describe("isEmpty", () => {
    const emptyValues = {
      undefined: undefined,
      null: null,
      "empty string": "",
      "whitespace string": "   ",
      "{} string": "{}",
      "[] string": "[]",
      "empty object": {},
      "empty array": []
    };

    Object.entries(emptyValues).forEach(([key, value]) => {
      test(`for ${key}`, () => {
        expect(isEmpty(value)).toBe(true);
      });
    });

    const values = {
      Date: new Date(),
      number: 1,
      string: "string",
      object: {
        a: 1
      },
      array: [1]
    };

    Object.entries(values).forEach(([key, value]) => {
      test(`for ${key}`, () => {
        expect(isEmpty(value)).toBe(false);
      });
    });
  });

  describe("isMatch", () => {
    test('input: blake patterns ["pAssword"]', () => {
      expect(isMatch("blake", ["pAssword"])).toBe(false);
    });

    test('input: pAssword patterns ["pAssword"]', () => {
      expect(isMatch("pAssword", ["pAssword"])).toBe(true);
    });

    test('input: passwordResetToken patterns ["pAssword"]', () => {
      expect(isMatch("passwordResetToken", ["pAssword"])).toBe(false);
    });

    test('input: myPassword patterns ["pAssword"]', () => {
      expect(isMatch("myPassword", ["pAssword"])).toBe(false);
    });

    test('input: blake patterns [" * pAssword"]', () => {
      expect(isMatch("blake", ["*pAssword"])).toBe(false);
    });

    test('input: pAssword patterns [" * pAssword"]', () => {
      expect(isMatch("pAssword", ["*pAssword"])).toBe(true);
    });

    test('input: passwordResetToken patterns [" * pAssword"]', () => {
      expect(isMatch("passwordResetToken", ["*pAssword"])).toBe(false);
    });

    test('input: myPassword patterns [" * pAssword"]', () => {
      expect(isMatch("myPassword", ["*pAssword"])).toBe(true);
    });

    test('input: blake patterns ["pAssword * "]', () => {
      expect(isMatch("blake", ["pAssword*"])).toBe(false);
    });

    test('input: pAssword patterns ["pAssword * "]', () => {
      expect(isMatch("pAssword", ["pAssword*"])).toBe(true);
    });

    test('input: passwordResetToken patterns ["pAssword * "]', () => {
      expect(isMatch("passwordResetToken", ["pAssword*"])).toBe(true);
    });

    test('input: myPassword patterns ["pAssword * "]', () => {
      expect(isMatch("myPassword", ["pAssword*"])).toBe(false);
    });

    test('input: blake patterns [" * pAssword * "]', () => {
      expect(isMatch("blake", ["*pAssword*"])).toBe(false);
    });

    test('input: pAssword patterns [" * pAssword * "]', () => {
      expect(isMatch("pAssword", ["*pAssword*"])).toBe(true);
    });

    test('input: passwordResetToken patterns [" * pAssword * "]', () => {
      expect(isMatch("passwordResetToken", ["*pAssword*"])).toBe(true);
    });

    test('input: myPassword patterns [" * pAssword * "]', () => {
      expect(isMatch("myPassword", ["*pAssword*"])).toBe(true);
    });

    test("should trim unicode whitespace without regex replacement", () => {
      expect(isMatch("\uFEFF myPassword \u00A0", ["\uFEFF *password* \u00A0"])).toBe(true);
    });
  });

  describe("startsWith", () => {
    test("input: blake prefix: blake", () => {
      expect(startsWith("blake", "blake")).toBe(true);
    });

    test("input: blake prefix: bl", () => {
      expect(startsWith("blake", "bl")).toBe(true);
    });

    test("input: blake prefix: Blake", () => {
      expect(startsWith("blake", "Blake")).toBe(false);
    });

    test("input: @@log:* prefix: @@log:", () => {
      expect(startsWith("@@log:*", "@@log:")).toBe(true);
    });

    test("input: test prefix: noPattern", () => {
      expect(startsWith("test", "noPattern")).toBe(false);
    });
  });

  describe("endsWith", () => {
    test("input: blake suffix: blake", () => {
      expect(endsWith("blake", "blake")).toBe(true);
    });

    test("input: blake suffix: ake", () => {
      expect(endsWith("blake", "ake")).toBe(true);
    });

    test("input: blake suffix: Blake", () => {
      expect(endsWith("blake", "Blake")).toBe(false);
    });

    test("input: @@log:* suffix: log:*", () => {
      expect(endsWith("@@log:*", "log:*")).toBe(true);
    });

    test("input: test suffix: noPattern", () => {
      expect(endsWith("test", "noPattern")).toBe(false);
    });
  });

  describe("toBoolean", () => {
    test("input: blake", () => {
      expect(toBoolean("blake")).toBe(false);
    });

    test("input: 0", () => {
      expect(toBoolean("0")).toBe(false);
    });

    test("input: no", () => {
      expect(toBoolean("no")).toBe(false);
    });

    test("input: false", () => {
      expect(toBoolean("false")).toBe(false);
    });

    test("input: false (boolean)", () => {
      expect(toBoolean(false)).toBe(false);
    });

    test("input: undefined", () => {
      expect(toBoolean(undefined)).toBe(false);
    });

    test("input: null", () => {
      expect(toBoolean(null)).toBe(false);
    });

    test("input: 1", () => {
      expect(toBoolean("1")).toBe(true);
    });

    test("input: yes", () => {
      expect(toBoolean("yes")).toBe(true);
    });

    test("input: true", () => {
      expect(toBoolean("true")).toBe(true);
    });

    test("input: true (boolean)", () => {
      expect(toBoolean(true)).toBe(true);
    });
  });
});
