'use strict';
/* Apró helyi MCP szerver a TreeAI MCP-kliens teszteléséhez (stdio). */
const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { ListToolsRequestSchema, CallToolRequestSchema } = require('@modelcontextprotocol/sdk/types.js');

const server = new Server({ name: 'treeai-test-server', version: '1.0.0' }, { capabilities: { tools: {} } });

const TOOLS = [
  {
    name: 'echo_text',
    description: 'Visszaadja a megadott szöveget, elé írva, hogy az MCP szerver válaszolt.',
    inputSchema: { type: 'object', properties: { text: { type: 'string', description: 'A visszhangozandó szöveg' } }, required: ['text'] }
  },
  {
    name: 'add_numbers',
    description: 'Két szám összegét adja vissza.',
    inputSchema: { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } }, required: ['a', 'b'] }
  }
];

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params;
  if (name === 'echo_text') {
    return { content: [{ type: 'text', text: `MCP válasz: ${String(args.text || '')}` }] };
  }
  if (name === 'add_numbers') {
    const sum = Number(args.a || 0) + Number(args.b || 0);
    return { content: [{ type: 'text', text: `${args.a} + ${args.b} = ${sum}` }], structuredContent: { sum } };
  }
  return { isError: true, content: [{ type: 'text', text: `Ismeretlen eszköz: ${name}` }] };
});

(async () => {
  const transport = new StdioServerTransport();
  await server.connect(transport);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
