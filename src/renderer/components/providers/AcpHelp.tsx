import { Help } from '../Help.tsx';

/** Contextual help for the optional ACP execution backend. */
export function AcpHelp() {
  return (
    <Help label="What is ACP?" className="w-[min(420px,80vw)]">
      <h4 className="mb-2 text-sm font-semibold">What is ACP?</h4>
      <p className="text-muted-foreground">ACP (Agent Client Protocol) is a common way for Orc to talk to different AI coding agents through the same interface, instead of a separate integration for each one.</p>
      <h5 className="mt-3 font-semibold">Why use it?</h5>
      <p className="text-muted-foreground">It can carry streaming messages, progress updates, tool calls, file changes, and permission requests from agents that support it.</p>
      <h5 className="mt-3 font-semibold">Do I need it?</h5>
      <p className="text-muted-foreground">No. ACP is optional. Your existing CLI integrations keep working exactly as before. Use it only for providers where you want Orc to speak ACP.</p>
      <h5 className="mt-3 font-semibold">Native support or an adapter?</h5>
      <p className="text-muted-foreground"><b>Native</b> means the provider already speaks ACP (OpenCode is the first example). An <b>adapter</b> is a small package that translates ACP for a provider that does not speak it natively.</p>
      <h5 className="mt-3 font-semibold">What happens when I choose ACP?</h5>
      <p className="text-muted-foreground">Only that provider changes. Existing agents and workflows are never migrated automatically. Nothing is installed globally: Orc launches the command shown here and reports a clear error if it is missing.</p>
      <p className="mt-3"><a href="https://agentclientprotocol.com/" target="_blank" rel="noreferrer" className="underline">Learn more at agentclientprotocol.com</a></p>
    </Help>
  );
}
