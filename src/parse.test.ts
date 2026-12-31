import { readFileSync } from "fs";
import { dirname, join } from "path";
import testAst from "../test-data/ast";
import {
  PrismaAstNode,
  PrismaSchema,
  PrismaType,
  SchemaExpression,
} from "./ast";
import {
  parsePrismaExpression,
  parsePrismaSchema,
  parsePrismaType,
} from "./parse";

const testData = join(dirname(__dirname), "test-data");

// Strip location and null/undefined from AST nodes for simpler testing
function stripAst<T extends PrismaAstNode>(node: T): T {
  return Object.entries(node).reduce<Record<string, unknown>>((obj, [k, v]) => {
    if (k !== "location" && v != null) {
      if (typeof v === "object") {
        if (!Array.isArray(v)) {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          v = stripAst(v);
        } else if (v.length > 0) {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-return
          v = v.map((e) => (typeof e === "object" ? stripAst(e) : e));
        }
      }
      obj[k] = v;
    }
    return obj;
  }, {}) as T;
}

describe("parsePrismaSchema", () => {
  test("empty schema", () => {
    expect(parsePrismaSchema("")).toStrictEqual<PrismaSchema>({
      kind: "schema",
      declarations: [],
    });
  });

  test("complete schema", () => {
    const ast = parsePrismaSchema(
      readFileSync(join(testData, "schema.prisma"), { encoding: "utf8" }),
    );
    // Uncomment temporarily to fix test-data/ast.json
    // console.log(JSON.stringify(ast));
    expect(JSON.parse(JSON.stringify(ast))).toStrictEqual(testAst);
  });

  test("type alias", () => {
    const ast = parsePrismaSchema(`type UUID = String @id @default(uuid())`);
    expect(stripAst(ast)).toStrictEqual<PrismaSchema>({
      kind: "schema",
      declarations: [
        {
          kind: "typeAlias",
          name: { kind: "name", value: "UUID" },
          type: {
            kind: "typeId",
            name: { kind: "name", value: "String" },
          },
          attributes: [
            {
              kind: "fieldAttribute",
              path: { kind: "path", value: ["id"] },
              args: [],
            },
            {
              kind: "fieldAttribute",
              path: { kind: "path", value: ["default"] },
              args: [
                {
                  kind: "functionCall",
                  path: { kind: "path", value: ["uuid"] },
                  args: [],
                },
              ],
            },
          ],
        },
      ],
    });
  });

  test("legacy required", () => {
    const ast = parsePrismaSchema(`
model M {
  f String!
}
`);
    expect(stripAst(ast)).toStrictEqual<PrismaSchema>({
      kind: "schema",
      declarations: [
        {
          kind: "model",
          name: { kind: "name", value: "M" },
          members: [
            {
              kind: "field",
              name: { kind: "name", value: "f" },
              type: {
                kind: "required",
                type: {
                  kind: "typeId",
                  name: { kind: "name", value: "String" },
                },
              },
              attributes: [],
            },
          ],
        },
      ],
    });
  });

  test("legacy list", () => {
    const ast = parsePrismaSchema(`
model M {
  f [String]
}
`);
    expect(stripAst(ast)).toStrictEqual<PrismaSchema>({
      kind: "schema",
      declarations: [
        {
          kind: "model",
          name: { kind: "name", value: "M" },
          members: [
            {
              kind: "field",
              name: { kind: "name", value: "f" },
              type: {
                kind: "list",
                type: {
                  kind: "typeId",
                  name: { kind: "name", value: "String" },
                },
              },
              attributes: [],
            },
          ],
        },
      ],
    });
  });
});

describe("parsePrismaType", () => {
  test("base type", () => {
    const id = "Identifier";
    expect(stripAst(parsePrismaType(id))).toStrictEqual<PrismaType>({
      kind: "typeId",
      name: { kind: "name", value: id },
    });
  });

  test("optional", () => {
    const id = "Identifier";
    expect(stripAst(parsePrismaType(`${id}?`))).toStrictEqual<PrismaType>({
      kind: "optional",
      type: {
        kind: "typeId",
        name: { kind: "name", value: id },
      },
    });
  });

  test("list", () => {
    const id = "Identifier";
    expect(stripAst(parsePrismaType(`${id}[]`))).toStrictEqual<PrismaType>({
      kind: "list",
      type: {
        kind: "typeId",
        name: { kind: "name", value: id },
      },
    });
  });
});

describe("parsePrismaExpression", () => {
  test.each([
    [String.raw`"\uD800\uDC00"`, "\u{10000}"],
    [String.raw`"\udbff\udfff"`, "\u{10ffff}"],
    [String.raw`"\ud7ff\ue000"`, "\ud7ff\ue000"],
    [String.raw`"\\ud800"`, String.raw`\ud800`],
    ['"😀"', "😀"],
  ])("decodes Unicode and literal backslashes in %s", (source, value) => {
    expect(stripAst(parsePrismaExpression(source))).toStrictEqual({
      kind: "literal",
      value,
    });
  });

  test("decodes string escapes", () => {
    const value = '"\\/\b\f\n\r\t\u00e9\ud83d\ude00';
    const source = String.raw`"\"\\\/\b\f\n\r\t\u00e9\ud83d\ude00"`;
    expect(stripAst(parsePrismaExpression(source))).toStrictEqual({
      kind: "literal",
      value,
    });
  });

  test.each([
    String.raw`"\ud800"`,
    String.raw`"\uDFFF"`,
    String.raw`"\ude00\ud83d"`,
    String.raw`"\uD800\uD800"`,
    String.raw`"\\\ud800"`,
    String.raw`"\uD800\u0041"`,
    String.raw`"\x41"`,
    String.raw`"\u123"`,
    String.raw`"\u12xy"`,
    '"a\nb"',
  ])("rejects invalid string %s", (source) => {
    expect(() => parsePrismaExpression(source)).toThrow();
  });

  test("path", () => {
    expect(
      stripAst(parsePrismaExpression("foo.bar")),
    ).toStrictEqual<SchemaExpression>({
      kind: "path",
      value: ["foo", "bar"],
    });
  });

  test("array", () => {
    expect(
      stripAst(parsePrismaExpression('["foo", "bar"]')),
    ).toStrictEqual<SchemaExpression>({
      kind: "array",
      items: [
        {
          kind: "literal",
          value: "foo",
        },
        {
          kind: "literal",
          value: "bar",
        },
      ],
    });
  });

  test("literal", () => {
    expect(
      stripAst(parsePrismaExpression('"foo.bar"')),
    ).toStrictEqual<SchemaExpression>({
      kind: "literal",
      value: "foo.bar",
    });
  });

  test("function call", () => {
    expect(
      stripAst(parsePrismaExpression('foo("bar")')),
    ).toStrictEqual<SchemaExpression>({
      kind: "functionCall",
      path: { kind: "path", value: ["foo"] },
      args: [{ kind: "literal", value: "bar" }],
    });
  });
});
