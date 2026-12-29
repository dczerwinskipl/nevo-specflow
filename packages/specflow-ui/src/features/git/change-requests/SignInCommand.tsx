/** What to run or to set to sign in to the host, as a disclosure shows it. */
export const SignInCommand = ({ children }: { readonly children: string }) => (
  <p className="font-mono text-content-primary [overflow-wrap:anywhere]">{children}</p>
);
