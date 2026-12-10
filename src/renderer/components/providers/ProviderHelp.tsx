import { Help } from '../Help.tsx';

export function ProviderHelp() {
  return (
    <Help label="How provider settings work" className="w-[min(460px,80vw)]">
      <h4 className="mb-2 text-sm font-semibold">How a provider call is built</h4>
      <p className="text-muted-foreground">Each node runs <code>Executable</code> + its arguments as a process started <b>inside the workflow’s project folder</b>. There’s no shell, and every argument is passed exactly as written.</p>
      <h5 className="mt-3 font-semibold">Placeholders in arguments</h5>
      <dl className="kv mt-1.5 grid grid-cols-[100px_1fr] gap-x-3 gap-y-1 text-[11px] [&>dt]:text-muted-foreground">
        <dt><code>{'{{prompt}}'}</code></dt><dd>Full rendered prompt. Custom CLIs: with no <code>{'{{prompt}}'}</code> argument, the prompt goes to stdin.</dd>
        <dt><code>{'{{model}}'}</code></dt><dd>The node’s Model choice (first in the list = default).</dd>
        <dt><code>{'{{effort}}'}</code></dt><dd>The node’s Thinking level.</dd>
        <dt><code>{'{{project.cwd}}'}</code></dt><dd>The project folder, for tools that need an explicit path flag.</dd>
        <dt><code>{'{{inputs.x}}'}</code></dt><dd>A Start input. <code>{'{{nodes.ID.output}}'}</code> is another node’s output.</dd>
        <dt><code>{'{{vars.name}}'}</code></dt><dd>A saved run variable from <code>{'{{ask[name]:Question}}'}</code>, <code>{'{{fileRead[name]:Question}}'}</code> or <code>{'{{filePath[name]:Question}}'}</code>.</dd>
      </dl>
      <h5 className="mt-3 font-semibold">Example</h5>
      <pre className="mt-1">--workdir {'{{project.cwd}}'} --model {'{{model}}'} --prompt {'{{prompt}}'}</pre>
      <h5 className="mt-3 font-semibold">Other fields</h5>
      <dl className="kv mt-1.5 grid grid-cols-[100px_1fr] gap-x-3 gap-y-1 text-[11px] [&>dt]:text-muted-foreground">
        <dt>Models</dt><dd>Offered on nodes. Empty = the CLI’s own default.</dd>
        <dt>Thinking</dt><dd>Levels offered on nodes. Unset = the CLI default.</dd>
        <dt>Environment</dt><dd>Passed as-is, with no placeholders. Keep secrets in your shell; Orc inherits it.</dd>
        <dt>Output</dt><dd>Custom CLIs: stdout becomes the node’s output.</dd>
      </dl>
    </Help>
  );
}
