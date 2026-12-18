# Watch and remote hosts

Commands for watching an interactive user pane and running blocks on remote Rex hosts.

## Watch a pane the user hands you

A block ID the user hands you is an interactive pane where they work while you watch. Type into it only when the user asks, and only at a shell prompt.

Capture the pane first (`rex capture -s "$REX_SESSION" -b <block> --trim`), then watch its event stream in the background. Replace `<block>`:

```sh
nu -c 'let b = "<block>"; rex events -s $env.REX_SESSION --json | lines | each {|l| let e = ($l | from json | get payload.event); let p = $e.payload; if ($p.block_id? != $b) { return }; if $e.type == "block_closed" { print "pane closed"; exit 0 }; match $p.name? { "title_changed" => { print $"title: ($p.payload.title)" }, "pwd_changed" => { print "prompt returned" }, "program_status_changed" => { print $"status: ($p.payload.record? | to nuon)" }, "child_exited" => { print $"shell exited ($p.payload.exit_code)"; exit 0 }, _ => {} } } | ignore'
```

A `title:` line shows the command that started. `prompt returned` means the command finished, so capture the pane again to read the new output. Use the longest timeout your tool allows, and restart the watch each time it ends until the user releases or closes the pane.

## Run on other hosts

Add `-S <host>` to each `rex` command. `rex hosts` lists the configured host labels. Your local `REX_SESSION` and `REX_BLOCK` IDs do not apply on a remote host, so pick or create a labeled session there. Use SSH only when a host has no Rex server:

```sh
rex hosts
rex -S <host> new "[<agent>] <task>" --json
rex -S <host> run -s <session> --wait --keep-open --focus=false --label "[<agent>] <step>" -- nu -c 'cd <dir>; <cmd>'
```

A terminal on a remote host starts in the remote home directory, so change directory inside the command.
