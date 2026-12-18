// Test-only extension for the chat smoke test. A chat participant (@fixture) streams a scripted response in small
// chunks, like a real model would, including a tool call, so Power Mode's chat effects can be checked without a
// sign-in. Chat needs a language model selected for every request, so this also provides a fake one.
const vscode = require('vscode');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const PARAGRAPHS = [
    'Power Mode turns every keystroke into a celebration, with explosions, a combo meter and a little screen shake.',
    'And now your agent gets to feel the power too: responses glow and explode as they stream in.',
];
const BULLETS = ['Explosions', 'Combo meter', 'Screen shake', 'Chat effects'];
const TOOL = 'powermode_fixture_lookup';
const SIMPLE_TOOL = 'powermode_fixture_charge';
const SLOW_TOOL = 'powermode_fixture_wait';

async function streamWords(stream, text, token) {
    for (const word of text.split(' ')) {
        if (token.isCancellationRequested) {
            return;
        }
        stream.markdown(word + ' ');
        await sleep(40);
    }
}

function activate(context) {
    context.subscriptions.push(vscode.lm.registerLanguageModelChatProvider('powermode-test', {
        provideLanguageModelChatInformation: () => [{
            id: 'fixture-model',
            name: 'Power Mode fixture model',
            family: 'powermode-fixture',
            version: '1',
            maxInputTokens: 100000,
            maxOutputTokens: 10000,
            // The Local agent only offers models that can call tools
            capabilities: { toolCalling: true },
        }],
        provideTokenCount: async (model, text) => Math.ceil((typeof text === 'string' ? text : JSON.stringify(text.content)).length / 4),
        provideLanguageModelChatResponse: async (model, messages, options, progress) => {
            progress.report(new vscode.LanguageModelTextPart('Power Mode fixture model'));
        },
    }));

    context.subscriptions.push(vscode.lm.registerTool(TOOL, {
        prepareInvocation: () => ({ invocationMessage: 'Looking up Power Mode', pastTenseMessage: 'Looked up Power Mode' }),
        invoke: async () => {
            await sleep(1000);
            return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart('Power Mode has explosions, a combo meter and chat effects.')]);
        },
    }));

    // A tool without result details, which VS Code shows as a plain progress line instead of expandable input/output
    context.subscriptions.push(vscode.lm.registerTool(SIMPLE_TOOL, {
        prepareInvocation: () => ({ invocationMessage: 'Charging the combo meter', pastTenseMessage: 'Charged the combo meter' }),
        invoke: async () => {
            await sleep(1000);
            const result = new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart('Charged.')]);
            // From the chatParticipantPrivate proposal
            result.toolResultDetails = [];
            return result;
        },
    }));

    context.subscriptions.push(vscode.lm.registerTool(SLOW_TOOL, {
        prepareInvocation: () => ({ invocationMessage: 'Waiting for more power', pastTenseMessage: 'Waited for more power' }),
        invoke: async (options, token) => {
            for (let i = 0; i < 300 && !token.isCancellationRequested; i++) {
                await sleep(100);
            }
            return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart('Done waiting.')]);
        },
    }));

    // VS Code only asks a provider for its models when something requests them, so the model picker wouldn't offer
    // the fixture model until then
    vscode.lm.selectChatModels({ vendor: 'powermode-test' }).then(undefined, () => undefined);

    const participant = vscode.chat.createChatParticipant('powermode-test.fixture', async (request, chatContext, stream, token) => {
        // With the request's invocation token, the tool call is rendered in the response like an agent's. That needs a
        // proposed API, which can change, so the rest of the response streams even if it fails.
        const callTool = async (name = TOOL) => {
            try {
                await vscode.lm.invokeTool(name, { input: { topic: 'power mode' }, toolInvocationToken: request.toolInvocationToken }, token);
            } catch (error) {
                console.warn('[powermode fixture] tool call failed:', error && error.message);
            }
        };
        const paragraphs = async () => {
            for (const paragraph of PARAGRAPHS) {
                await streamWords(stream, paragraph, token);
                stream.markdown('\n\n');
            }
        };
        const list = async () => {
            for (const bullet of BULLETS) {
                stream.markdown('- ');
                await streamWords(stream, bullet, token);
                stream.markdown('\n');
            }
        };

        // The prompt picks how the response ends, so every kind of write head gets exercised
        switch (request.prompt.trim().split(/\s+/).pop()) {
            case 'list':
                // Ends with a list
                await paragraphs();
                await list();
                break;
            case 'tool':
                // Ends with a tool call
                await paragraphs();
                await callTool();
                break;
            case 'simple-tool':
                // Ends with a tool call that has no result details. VS Code only shows its completed layout while the
                // response is still streaming for a moment, so it waits before the response completes.
                await paragraphs();
                await callTool(SIMPLE_TOOL);
                await sleep(1000);
                break;
            case 'stop':
                // A tool call that takes long enough for the test to stop the response while it runs
                await paragraphs();
                await callTool(SLOW_TOOL);
                break;
            case 'thinking':
                // Thinks, then calls tools in a row (VS Code groups consecutive tool calls in a thinking box), then answers
                if (typeof stream.thinkingProgress !== 'function') {
                    stream.markdown('This VS Code version has no thinking API.');
                    break;
                }
                for (const word of 'Thinking about explosions. Power Mode should feel powerful.'.split(' ')) {
                    stream.thinkingProgress({ text: word + ' ', id: 'thinking' });
                    await sleep(60);
                }
                await callTool();
                await callTool();
                await callTool();
                await paragraphs();
                break;
            default:
                stream.progress('Thinking about power');
                await sleep(1500);
                await callTool();
                await paragraphs();
                await list();
                stream.markdown('\n```js\nconst power = "mode";\n```\n');
                await sleep(300);
                await streamWords(stream, 'Power level: over 9000.', token);
        }
        return {};
    });
    context.subscriptions.push(participant);
}

module.exports = { activate };
