#!/usr/bin/perl
# Tests for the agent. Run from the repository's top folder: prove agent/t
use strict;
use warnings;
no warnings 'once';
use Cwd ();
use File::Basename qw(dirname);
use File::Temp qw(tempdir);
use JSON::PP;
use MIME::Base64;
use Test::More;
use Time::HiRes qw(sleep time);

my $agent = dirname(__FILE__) . '/../easyvisor-agent';
require($agent =~ m{^/} ? $agent : "./$agent");

my $dir = tempdir(CLEANUP => 1);
sub put { my ($name, $text) = @_; open(my $f, '>', "$dir/$name") or die $!; print $f $text; close $f; }
sub ran { open(my $f, '<', "$dir/ran") or return ''; local $/; return <$f>; }

# A stand-in for pct, which removes the lock from the file after a moment.
put('pct', "#!/bin/sh\nsleep \${PCT_WAIT:-0}\necho \"\$@\" >> $dir/ran\n[ -e $dir/stuck ] && { echo 'unable to lock'; exit 1; }\nsed -i '1,/^\\[/{/^lock:/d}' $dir/\$2.conf\n");
chmod 0755, "$dir/pct";
$EasyvisorAgent::CT_DIR = $dir;
$EasyvisorAgent::PCT = "$dir/pct";
$EasyvisorAgent::SELF = $agent;
$EasyvisorAgent::IS_ROOT = sub { 1 };

sub ask { my $m = EasyvisorAgent::answer(encode_base64(encode_json({ id => 1, @_ }), '')); return $m; }

put('101.conf', "arch: amd64\nlock: backup\nhostname: web\n\n[before]\nlock: snapshot\n");
is(EasyvisorAgent::lock_of(101), 'backup', 'reads the lock');
is(EasyvisorAgent::lock_of(102), undef, 'a container that is not here');

like(ask(do => 'unlock', vmid => 101, lock => 'migrate')->{error}, qr/locked for something else \(backup, not migrate\)/, 'refuses when the lock changed');
like(ask(do => 'unlock', vmid => 102, lock => 'backup')->{error}, qr/isn't on this node/, 'refuses a container that is not here');
for my $bad ('101; reboot', '../101', '1', "101\n", '') {
    like(ask(do => 'unlock', vmid => $bad, lock => 'backup')->{error}, qr/isn't a container ID/, 'refuses a bad ID');
}
like(ask(do => 'unlock', vmid => 101, lock => 'a b')->{error}, qr/isn't a lock name/, 'refuses a bad lock name');
like(ask(do => 'reboot')->{error}, qr/can't do that/, 'refuses an action that is not on the list');
is(EasyvisorAgent::answer('not base64 json'), undef, 'ignores noise');
{
    local $EasyvisorAgent::IS_ROOT = sub { 0 };
    like(ask(do => 'unlock', vmid => 101, lock => 'backup')->{error}, qr/needs root/, 'refuses without root');
}
is(ran(), '', 'nothing ran for any refusal');
is(EasyvisorAgent::lock_of(101), 'backup', 'still locked after every refusal');

put('stuck', '');
like(ask(do => 'unlock', vmid => 101, lock => 'backup')->{error}, qr/did not remove the lock: unable to lock/, 'says why when pct fails');
unlink "$dir/stuck", "$dir/ran";

is_deeply(ask(do => 'unlock', vmid => 101, lock => 'backup')->{result}{was}, 'backup', 'unlocks');
is(ran(), "unlock 101\n", 'ran pct unlock once');
is(EasyvisorAgent::lock_of(101), '', 'the lock is gone, and the snapshot kept its own');
is(ask(do => 'unlock', vmid => 101, lock => 'backup')->{result}{was}, undef, 'nothing to do when it is already unlocked');

# Serving over a connection.
sub start {
    pipe(my $cr, my $pw) or die; pipe(my $pr, my $cw) or die;
    my $pid = fork() // die;
    if (!$pid) { close $pw; close $pr; EasyvisorAgent::serve($cr, $cw); POSIX::_exit(0); }
    close $cr; close $cw;
    $pw->autoflush(1);
    return ($pid, $pw, $pr);
}
sub got { my ($fh) = @_; my $l = <$fh> // return undef; $l =~ /^\x1eEV:(\S+)\n$/ or die "odd line: $l"; return decode_json(decode_base64($1)); }
sub say_to { my ($fh, %m) = @_; print $fh encode_base64(encode_json(\%m), ''), "\n"; }

my ($pid, $w, $r) = start();
my $hello = got($r)->{hello};
is($hello->{version}, $EasyvisorAgent::VERSION, 'says hello with its version');
is_deeply($hello->{actions}, [qw(end_shell fsck host_join host_look node_ceph node_clear node_find node_mark node_pack node_put node_save node_saved node_take node_update node_vote roll_ask roll_check roll_join roll_start roll_status script shells unlock)], 'lists its actions');
say_to($w, id => 7, do => 'nothing');
is(got($r)->{id}, 7, 'answers with the same id');
say_to($w, id => 8, do => 'end');
ok(got($r)->{end}, 'ends when asked');
waitpid($pid, 0);
is($?, 0, 'and exits');

($pid, $w, $r) = start();
got($r);
close $w;
waitpid($pid, 0);
is($?, 0, 'exits when the connection closes');

{
    local $EasyvisorAgent::IDLE = 1;
    ($pid, $w, $r) = start();
    got($r);
    is(got($r)->{bye}, 'idle', 'ends when nothing uses it');
    waitpid($pid, 0);
}

# Closing the connection in the middle of a change: the change finishes, then the agent exits.
put('103.conf', "lock: backup\n");
unlink "$dir/ran";
$ENV{PCT_WAIT} = 1;
($pid, $w, $r) = start();
got($r);
say_to($w, id => 9, do => 'unlock', vmid => 103, lock => 'backup');
sleep 0.4;
kill 'HUP', $pid;
close $w; close $r;
waitpid($pid, 0);
is($?, 0, 'exits after a hangup');
is(EasyvisorAgent::lock_of(103), '', 'but finishes the unlock first');

# Checking a filesystem. A stand-in for Proxmox's task library runs the task in the background.
like(ask(do => 'fsck', vmid => '101 x')->{error}, qr/isn't a container ID/, 'fsck refuses a bad ID');
like(ask(do => 'fsck', vmid => 101, disk => 'mp0;id')->{error}, qr/isn't a container's disk/, 'fsck refuses a bad disk');
like(ask(do => 'fsck', vmid => 102)->{error}, qr/isn't on this node/, 'fsck refuses a container that is not here');
put('104.conf', "lock: backup\n");
like(ask(do => 'fsck', vmid => 104)->{error}, qr/is locked \(backup\)/, 'fsck refuses a locked container');
unlink "$dir/ran";
$ENV{PCT_WAIT} = 0;
like(ask(do => 'fsck', vmid => 101)->{error}, qr/couldn't start the check as a task/, 'fsck says so when it cannot be a task');
is(ran(), '', 'and checks nothing then');
mkdir "$dir/lib"; mkdir "$dir/lib/PVE";
put('lib/PVE/RPCEnvironment.pm', <<'PM');
package PVE::RPCEnvironment;
sub setup_default_cli_env { } sub get { return bless {} }
sub fork_worker {
    my ($s, $type, $id, $user, $sub) = @_;
    my $upid = "UPID:here:0001:$type:$id:$user:";
    # As Proxmox does for a program on the command line: the parent stays until the task
    # ends, and repeats an error on its STDERR before it writes it to the log.
    pipe(my $r, my $w);
    my $pid = fork();
    if (!$pid) { close $r; open(STDOUT, '>', "$ENV{T_DIR}/log"); $| = 1; setpgrp; $SIG{TERM} = sub { die "received interrupt\n" }; open(my $p, '>', "$ENV{T_DIR}/pid"); print $p $$; close $p; eval { $sub->($upid) }; close STDOUT; print $w $@; close $w; require POSIX; POSIX::_exit(0); }
    close $w;
    my $err = join '', <$r>;
    waitpid($pid, 0);
    if ($err ne '') {
        local $SIG{PIPE} = sub { die "broken pipe\n" };
        eval { syswrite(STDERR, $err); 1 } or $err = $@;
        open(my $log, '>>', "$ENV{T_DIR}/log"); print $log "TASK ERROR: $err"; close $log;
    }
    return $upid;
}
1;
PM
{
    # The agent runs pct by its real path, so the task gets the stand-in through a wrapper.
    put('agent', "require '" . Cwd::abs_path($agent) . "';\n\$EasyvisorAgent::PCT = '$dir/pct';\nexit EasyvisorAgent::main(\@ARGV);\n");
    local $EasyvisorAgent::SELF = "$dir/agent";
    local $ENV{PERL5LIB} = "$dir/lib";
    local $ENV{T_DIR} = $dir;
    local $ENV{PCT_WAIT} = 1;
    my $t = time;
    is(ask(do => 'fsck', vmid => 101, disk => 'mp1', force => 1)->{result}{upid}, 'UPID:here:0001:ctfsck:101:root@pam:', 'fsck answers with its task');
    cmp_ok(time - $t, '<', 0.9, 'without waiting for the check');
    until_ok(sub { ran() eq "fsck 101 --device mp1 --force 1\n" }, 'and the check goes on');
    local $ENV{PCT_WAIT} = 0;
    my $log = sub { open(my $f, '<', "$dir/log") or return ''; local $/; return <$f> // ''; };
    for my $c ([1, qr/are repaired\.\n\z/, 'a repaired filesystem is a success'], [4, qr/TASK ERROR: pct fsck failed: exit code 255/, 'errors that are left are a failure']) {
        put('pct', "#!/bin/sh\necho \"command 'fsck -a -l /dev/x' failed: exit code $c->[0]\" >&2\nexit 255\n");
        ask(do => 'fsck', vmid => 101);
        until_ok(sub { $log->() =~ $c->[1] }, $c->[2]);
    }
}

sub until_ok {
    my ($sub, $what, $s) = @_;
    my $until = time + ($s // 6);
    while (time < $until) { return pass($what) if $sub->(); sleep 0.05; }
    return fail($what);
}

# Community scripts. A folder stands in for GitHub, and pct is a stand-in that knows "status" and "exec".
{
    my ($sha, $core) = ('a' x 40, 'b' x 40);
    my @job = (do => 'script', what => 'install', slug => 'demo', commit => $sha, core => $core, vmid => 200);
    put('201.conf', "arch: amd64\n");
    put('vmlist', '{"version":1,"ids":{"200":{"node":"here"},"300":{"node":"other"}}}');
    local $EasyvisorAgent::VMLIST = "$dir/vmlist";
    like(ask(@job, slug => '../x')->{error}, qr/isn't a script's name/, 'scripts: refuses a bad name');
    like(ask(@job, slug => "demo\n")->{error}, qr/isn't a script's name/, 'scripts: refuses a name with a line break');
    like(ask(@job, commit => 'main')->{error}, qr/isn't a commit/, 'scripts: refuses anything but a full commit');
    like(ask(@job, what => 'remove')->{error}, qr/isn't something a script can do/, 'scripts: refuses other actions');
    like(ask(@job, vars => { 'PATH' => '/tmp' })->{error}, qr/isn't a setting: PATH/, 'scripts: only takes the scripts\' own settings');
    like(ask(@job, vars => { var_ctid => 101 })->{error}, qr/isn't a setting: var_ctid/, 'scripts: refuses settings that change what is made');
    like(ask(@job, vars => { var_pw => "a\nb" })->{error}, qr/var_pw can't be used/, 'scripts: refuses line breaks in a value');
    like(ask(@job, vmid => 201)->{error}, qr/already in use/, 'scripts: refuses an ID used here');
    like(ask(@job, vmid => 300)->{error}, qr/already in use/, 'scripts: refuses an ID used on another node');
    like(ask(@job, what => 'update', vmid => 299)->{error}, qr/isn't on this node/, 'scripts: refuses to update a container that is not here');
    { local $EasyvisorAgent::IS_ROOT = sub { 0 }; like(ask(@job)->{error}, qr/needs root/, 'scripts: refuses without root'); }

    mkdir "$dir/$_" for 'gh', 'gh/ProxmoxVE', "gh/ProxmoxVE/$sha", "gh/ProxmoxVE/$sha/ct", 'cs';
    put('vmlist', '{"version":1,"ids":{}}');
    mkdir "$dir/pve";
    put('agent', "require '" . Cwd::abs_path($agent) . "';\n\$EasyvisorAgent::PCT = '$dir/pct';\n\$EasyvisorAgent::CT_DIR = '$dir';\n\$EasyvisorAgent::LXC_DIR = '$dir/lxc';\n\$EasyvisorAgent::VMLIST = '$dir/vmlist';\n\$EasyvisorAgent::SCRIPTS = 'file://$dir/gh';\n\$EasyvisorAgent::PVE = '$dir/pve';\n\$EasyvisorAgent::ICONS = 'file://$dir/icons';\n\$EasyvisorAgent::SCRIPT_DIR = '$dir/cs';\n\$EasyvisorAgent::LOCK_DIR = '$dir';\n\@EasyvisorAgent::AGAIN = (1);\n\$EasyvisorAgent::PVESM = '$dir/pvesm';\n\$EasyvisorAgent::END_WAIT = 1;\nexit EasyvisorAgent::main(\@ARGV);\n");
    put('pct', "#!/bin/bash\nif [ \"\$1\" = status ]; then echo status: \$(cat $dir/state); exit; fi\nif [ \"\$1\" = stop ]; then echo \"\$@\" >> $dir/ran; exit; fi\nif [ \"\$1\" = unlock ]; then echo \"\$@\" >> $dir/ran; sed -i /^lock:/d $dir/\$2.conf; exit; fi\nif [ \"\$1\" = destroy ]; then grep -q ^lock: $dir/\$2.conf && { echo CT is locked; exit 1; }; echo \"\$@\" >> $dir/ran; [ -e $dir/stuck ] && { echo it is in use; exit 1; }; sleep \$(cat $dir/slow 2>/dev/null || echo 0); echo going; echo gone >&2; rm $dir/\$2.conf; exit; fi\nshift 3\n[ \"\$1\" = sed ] && { echo \"\$@\" >> $dir/ran; exit 0; }\nexec \"\$@\"\n");
    local $EasyvisorAgent::SELF = "$dir/agent";
    local $ENV{PERL5LIB} = "$dir/lib";
    local $ENV{T_DIR} = $dir;
    my $log = sub { open(my $f, '<', "$dir/log") or return ''; local $/; return <$f> // ''; };
    my $script = sub { put("gh/ProxmoxVE/$sha/ct/demo.sh", "#!/usr/bin/env bash\n# \$COMMUNITY_SCRIPTS_CORE_URL\n$_[0]\n"); unlink "$dir/log", "$dir/ran"; };
    my $head = qr/\AInstalling container 200 with community script demo for Easyvisor\nScripts at commit a{40}, shared code at b{40}\n/;

    $script->("env | grep -E '^(var_|mode|PHS|COMM|T_DIR|EASY)' | sort > $dir/env\nprintf '\\033[33mworking\\033[0m\\nworking\\n\\n10%%\\r20%%\\n'\necho 'hostname: demo' > $dir/200.conf");
    my $r = ask(@job, stats => 'no', vars => { var_pw => "it's \$(id) \"\x{e9}\"", var_cpu => 2 });
    is($r->{result}{upid}, 'UPID:here:0001:csinstall:200:root@pam:', 'scripts: answers with its task');
    until_ok(sub { $log->() =~ /${head}working\n20%\n\z/ && ran() =~ /bin\/update/ }, 'scripts: passes the output on, without colours and repeats');
    open(my $f, '<:utf8', "$dir/env"); my $env = join '', <$f>; close $f;
    is($env, "COMMUNITY_SCRIPTS_CORE_URL=file://$dir/gh/core/$core\nCOMMUNITY_SCRIPTS_URL=file://$dir/gh/ProxmoxVE/$sha\nPHS_SILENT=1\nmode=generated\nvar_cpu=2\nvar_ctid=200\nvar_pw=it's \$(id) \"\x{e9}\"\n",
        'scripts: both parts are tied to their commits, settings arrive as they are, and nothing else does');
    unlike($log->(), qr/it's/, 'scripts: no setting in the log');
    is(ran(), "sed -i -e s#/ProxmoxVE/$sha#/ProxmoxVE/main#g -e s#/core/$core#/core/main#g /usr/bin/update\n", "scripts: the container's own update command follows the newest version again");
    open($f, '<', "$dir/cs/diagnostics"); is(scalar <$f>, "DIAGNOSTICS=no\n", 'scripts: the statistics choice is set'); close $f;

    ok(-e "$dir/200.conf", 'scripts: a finished install keeps its container');

    # The app's icon. A folder stands in for the site they come from.
    my $icon = sub { open(my $i, '<:raw', "$dir/pve/easyvisor/icons/$_[0]") or return undef; local $/; return <$i>; };
    ok(!-e "$dir/pve/easyvisor", 'scripts: keeps no icon when none was named');
    like(ask(@job, icon => $_)->{error}, qr/isn't an icon's name/, 'scripts: refuses a bad icon name') for '../x', "x\n", 'x/y', '-x';
    my $pic = "RIFF\x{0a}\0\0\0WEBPxyz";
    mkdir "$dir/icons"; mkdir "$dir/icons/webp"; mkdir "$dir/icons/png";
    put('icons/webp/demo.webp', $pic); put('icons/webp/page.webp', '<html>'); put('icons/png/demo.png', "\x89PNG\r\n..");
    my $with = sub { unlink "$dir/200.conf"; $script->("echo 'hostname: demo' > $dir/200.conf"); ask(@job, icon => $_[0]); until_ok(sub { ran() =~ /bin\/update/ }, "scripts: installs with the icon $_[0]"); };
    $with->('demo'); is($icon->('demo.webp'), $pic, 'scripts: keeps a copy of the icon');
    $with->('demo.png'); is($icon->('demo.png'), "\x89PNG\r\n..", 'scripts: also one that is a PNG');
    $with->('page'); is($icon->('page.webp'), undef, 'scripts: but nothing that is no picture');
    like($log->(), qr/Didn't keep a copy of the app's icon: That isn't a picture/, 'scripts: and says so');
    $with->('none'); like($log->(), qr/Didn't keep a copy[^\n]*Couldn't download/, 'scripts: an icon that is not there does not fail the install');
    is(join(' ', map { s{.*/}{}r } glob "$dir/pve/easyvisor/icons/*"), 'demo.png demo.webp', 'scripts: leaves no unfinished files');
    unlink "$dir/200.conf";
    $script->("printf '  \\342\\234\\226\\357\\270\\217  This script is disabled\\n' >&2");
    ask(@job);
    until_ok(sub { $log->() =~ /is disabled\nTASK ERROR: The script ended without making container 200/ }, 'scripts: a normal end without a container is a failure');
    my $cross = "printf '  \\342\\234\\226\\357\\270\\217  %s\\n'";
    my $fails = "echo 'tags: app;community-script' > $dir/200.conf; $cross 'No space left'; $cross 'Could not read your response (stdin error) - keeping container 200 for safety.'; exit 7";
    $script->($fails);
    mkdir "$dir/$_" for 'lxc', 'lxc/200', 'lxc/200/rootfs', 'lxc/200/passthrough';
    put('lxc/200/rules.seccomp', "2\n");
    ask(@job);
    until_ok(sub { $log->() =~ /\nRemoving container 200, which isn't finished\nTASK ERROR: The script failed \(exit code 7\)\. Its unfinished container 200 was removed\. The script said: No space left\n/ }, 'scripts: a failed install removes its container and says why it failed');
    is(ran(), "stop 200\ndestroy 200\n", 'scripts: stops it first');
    ok(!-e "$dir/200.conf", 'scripts: and it is gone');
    ok(!-e "$dir/lxc/200", 'scripts: with what LXC kept of it');
    unlike($log->(), qr/for safety/, 'scripts: the log does not say that it is kept');
    mkdir "$dir/lxc/200"; put('lxc/200/other', '');
    my $hint = "printf '  \\360\\237\\222\\241  %s\\n'";
    my $check = "printf '  \\342\\234\\224\\357\\270\\217  done\\n'";
    $script->("echo 'tags: community-script' > $dir/200.conf; $cross old; $hint older; $check; $hint 'The gateway does not answer'; $hint 'No connection out'; $cross 'Base packages failed'; $cross 'in line 7: exit code 7 (Failed to connect): while executing command return 7'; $hint 'Hint: later'; exit 7");
    ask(@job);
    until_ok(sub { $log->() =~ /was removed\. The script said: Base packages failed\. The gateway does not answer\. No connection out\n/ }, 'scripts: says the cause, not only the line and the code');
    # the end of a real one, as it was on evtest
    $script->("echo 'tags: community-script' > $dir/200.conf; $hint 'Container network: gateway 192.0.2.1, DNS 192.0.2.1'; $hint 'The gateway 192.0.2.1 does not answer the container'; $hint 'The container has no connection out (1.1.1.1)'; $cross 'apt-get base packages installation failed'; $cross 'Installation failed in container 200 (exit code: 7)'; echo '  Error: Failed to connect'; echo 'What would you like to do?'; echo '  1) Remove container and exit'; echo '  3) Retry'; echo '  -) OOM retry exhausted'; echo 'Select option [1-3] (default: 1, auto-remove in 60s): bash: line 2182: /dev/tty: No such device or address'; $cross 'Could not read your response (stdin error) - keeping container 200 for safety.'; exit 7");
    ask(@job);
    until_ok(sub { $log->() =~ /The script said: apt-get base packages installation failed\. The gateway 192\.0\.2\.1 does not answer the container\. The container has no connection out \(1\.1\.1\.1\)\n/ }, 'scripts: and also when their last error only says that it failed');
    unlike($log->(), qr/would you like|Remove container and exit|Retry|OOM|Select option|dev\/tty/, 'scripts: the log leaves out the questions nobody can answer');
    ok(-e "$dir/lxc/200/other", 'scripts: leaves files it does not know');
    unlink "$dir/lxc/200/other"; rmdir "$dir/lxc/200";
    $script->("echo 'tags: community-script' > $dir/200.conf; $cross 'in line 7: exit code 9 (x): while executing command y'; exit 9");
    ask(@job);
    until_ok(sub { $log->() =~ /The script said: in line 7: exit code 9 \(x\)/ }, 'scripts: and those when there is nothing else');
    put('stuck', '');
    $script->($fails);
    ask(@job);
    until_ok(sub { $log->() =~ /\nit is in use\nTASK ERROR: .*container 200 couldn't be removed\. The log says why/ }, 'scripts: says when the container is still there');
    unlink "$dir/stuck", "$dir/200.conf";
    $script->("echo 'tags: community-script' > $dir/200.conf; echo ready; exec sleep 30");
    ask(@job);
    until_ok(sub { $log->() =~ /ready\n/ }, 'scripts: an install that is still going');
    my $end = sub { open(my $p, '<', "$dir/pid"); kill $_[0], -<$p>; };
    put('slow', '1.5');
    $end->('TERM');
    until_ok(sub { $log->() =~ /TASK ERROR: The installation was stopped\. What it made of container 200 is being removed\.\n/ }, 'scripts: a stopped install ends without waiting for the removal');
    ok(-e "$dir/200.conf", 'scripts: which goes on');
    $end->('KILL');
    until_ok(sub { !-e "$dir/200.conf" }, 'scripts: and removes the container, even when Proxmox kills what is left of the task');
    # Killed at once, while something the script started still makes the container.
    $script->("(setsid sh -c 'sleep 1; echo tags: community-script > $dir/200.conf; touch $dir/late') & echo ready; exec sleep 30");
    until_ok(sub { ask(@job); sleep 0.3; $log->() =~ /ready\n/ }, 'scripts: another one with that ID');
    $end->('KILL');
    unlink "$dir/log";
    ask(@job);
    until_ok(sub { $log->() =~ /TASK ERROR: The last installation with ID 200 is still being cleaned up/ }, 'scripts: no new install with an ID that is still being cleaned up');
    until_ok(sub { -e "$dir/late" && !-e "$dir/200.conf" }, 'scripts: waits for what the script started, then removes the container', 6);
    # Killed while a command inside the container goes on: it doesn't have to end first.
    $script->("echo 'tags: community-script' > $dir/200.conf; (setsid sleep 40; :) & setsid sleep 40 & echo ready; exec sleep 30");
    until_ok(sub { return $log->() =~ /ready\n/ if -e "$dir/200.conf"; ask(@job); sleep 0.3; 0 }, 'scripts: and once more');
    my $since = time;
    $end->('KILL');
    until_ok(sub { !-e "$dir/200.conf" }, 'scripts: a command that goes on inside does not hold up the removal', 12);
    cmp_ok(time - $since, '<', 10, 'scripts: which takes seconds');
    unlink "$dir/slow";
    until_ok(sub { open(my $l, '>>', "$dir/easyvisor-install-200.lock"); flock($l, Fcntl::LOCK_EX() | Fcntl::LOCK_NB()) }, 'scripts: and is done');
    $script->("echo 'tags: mine' > $dir/200.conf; exit 7");
    ask(@job);
    until_ok(sub { $log->() =~ /TASK ERROR: .*it was kept/ }, 'scripts: never removes a container without the tag of the scripts');
    is(ran(), '', 'scripts: and does not touch it');
    # Proxmox killed while it unpacked the template: no tag yet, and the settings don't name the disk.
    unlink "$dir/200.conf";
    mkdir "$dir/disks"; put("disks/vm-200-disk-9", '');
    put('pvesm', "#!/bin/bash\n[ \$1 = list ] && { echo Volid Format; ls $dir/disks | sed 's/^/pool:/;s/\$/ raw/'; exit; }\necho \"\$@\" >> $dir/ran\nunlink $dir/disks/\${2#pool:}\n");
    chmod 0755, "$dir/pvesm";
    my $half = "printf 'lock: create\\nmeta: creation-pct=6,ctime=%s\\n'";
    $script->("$half \$(date +%s) > $dir/200.conf; touch $dir/disks/vm-200-disk-0; exit 1");
    ask(@job, vars => { var_container_storage => 'pool' });
    until_ok(sub { $log->() =~ /TASK ERROR: .*unfinished container 200 was removed/ }, 'scripts: removes a half-made container');
    is(ran(), "unlock 200\nstop 200\ndestroy 200\nfree pool:vm-200-disk-0\n", 'scripts: with its disk, and no disk that was there before');
    $script->("printf 'lock: create\\nmeta: rtime=%s,uid=0\\n' \$(date +%s%3N) > $dir/200.conf; exit 1");
    ask(@job);
    until_ok(sub { $log->() =~ /TASK ERROR: .*unfinished container 200 was removed/ }, 'scripts: also when its time is in milliseconds, as while unpacking');
    # Proxmox undid the container itself, but left its folder.
    mkdir "$dir/lxc/200"; mkdir "$dir/lxc/200/rootfs";
    $script->("exit 1");
    ask(@job);
    until_ok(sub { $log->() =~ /TASK ERROR: The script failed/ }, 'scripts: a failure without a container');
    ok(!-e "$dir/lxc/200", 'scripts: clears the empty folder too');
    $script->("$half 1700000000 > $dir/200.conf; exit 1");
    ask(@job);
    until_ok(sub { $log->() =~ /TASK ERROR: .*it was kept/ }, 'scripts: but not one that was made at another time');
    unlink "$dir/200.conf";
    put("gh/ProxmoxVE/$sha/ct/demo.sh", "#!/bin/bash\necho old\n");
    ask(@job);
    until_ok(sub { $log->() =~ /TASK ERROR: This version of the script can't be tied/ }, 'scripts: refuses a version that would load the newest shared code');
    ask(@job, slug => 'missing');
    until_ok(sub { $log->() =~ /TASK ERROR: Couldn't download / }, 'scripts: says when the script is not there');

    put('state', 'stopped');
    like(ask(@job, what => 'update', vmid => 201)->{error}, qr/isn't running/, 'scripts: only updates a running container');
    put('state', 'running');
    $script->("env | grep -E '^(var_|mode|PHS)' | sort\nprintf '  \\342\\234\\226\\357\\270\\217  Only through its own page\\n'");
    is(ask(@job, what => 'update', vmid => 201, force => 1)->{result}{upid}, 'UPID:here:0001:csupdate:201:root@pam:', 'scripts: an update is a task too');
    until_ok(sub { $log->() =~ /PHS_SILENT=1\nvar_force_breaking_update=yes\nvar_ignore_disable=yes\nvar_ignore_os_mismatch=yes\n.*own page\nWARN: The script ended normally but reported a problem/s }, 'scripts: a forced update skips the checks, and a reported problem is a warning');
    $script->("echo working; printf '  \\342\\234\\226\\357\\270\\217  Not continuing: nobody to ask.\\n'; echo; exit 113");
    ask(@job, what => 'update', vmid => 201);
    until_ok(sub { $log->() =~ /TASK ERROR: The update failed \(exit code 113\)\. The script said: Not continuing: nobody to ask\.\n/ }, 'scripts: a failed update is a failure');
    $script->("echo 'curl: (6) Could not resolve host: raw.githubusercontent.com'; echo 'bash: line 1: catch_errors: command not found'; echo 'bash: line 35: msg_ok: command not found'; exit 127");
    ask(@job, what => 'update', vmid => 201);
    until_ok(sub { $log->() =~ /The update failed \(exit code 127\)\. The script said: curl: \(6\) Could not resolve host: raw\.githubusercontent\.com\n/ }, 'scripts: a download that failed is the cause, not what is missing because of it');
}

# Shells that outlive their window.
$ENV{SHELL} = '/bin/sh';
$EasyvisorAgent::SHELL_DIR = "$dir/shells";
sub window {
    my ($id, @set) = @_;
    pipe(my $cr, my $pw) or die; pipe(my $pr, my $cw) or die;
    my $pid = fork() // die;
    if (!$pid) {
        close $pw; close $pr;
        open(STDIN, '<&', $cr); open(STDOUT, '>&', $cw); open(STDERR, '>', '/dev/null');
        close $cr; close $cw;
        EasyvisorAgent::shell($id, @set);
        POSIX::_exit(0);
    }
    close $cr; close $cw;
    $pw->autoflush(1);
    return { pid => $pid, in => $pw, from => $pr, seen => '' };
}
sub sees {
    my ($x, $re, $s) = @_;
    my $until = time + ($s // 6);
    while (time < $until) {
        return 1 if $x->{seen} =~ $re;
        my $rd = ''; vec($rd, fileno($x->{from}), 1) = 1;
        next if select($rd, undef, undef, 0.1) <= 0;
        if (!sysread($x->{from}, $x->{seen}, 65536, length $x->{seen})) { $x->{done} = 1; return $x->{seen} =~ $re; }
    }
    return 0;
}
sub shut { my ($x) = @_; close $x->{in}; close $x->{from}; waitpid($x->{pid}, 0); }
sub request { my (%q) = @_; return "\x1eEV:" . encode_base64(encode_json({ shell => \%q }), '') . "\n"; }
sub info { return EasyvisorAgent::shell_info($_[0]) // {}; }

my $x = window('first', 3600, 1);
print { $x->{in} } "FOO=kept; echo a\$((40+2))b\n";
ok(sees($x, qr/a42b/), 'a kept shell runs commands');
is((stat "$dir/shells")[2] & 0777, 0700, 'its folder is private');
is((stat "$dir/shells/first.sock")[2] & 0777, 0600, 'and so is its socket');
is_deeply([@{ info('first') }{qw(secs wait closed)}], [3600, 1, undef], 'knows its settings, and that it is open');
print { $x->{in} } "echo x", request(secs => 900, wait => 0), "\$((1+1))y\n";
ok(sees($x, qr/x2y/), 'a request in the middle of typing is taken out');
is_deeply([@{ info('first') }{qw(secs wait)}], [900, 0], 'and changes the settings');
shut($x);
until_ok(sub { defined info('first')->{closed} }, 'closing the window leaves the shell');
$x = window('first');
ok(sees($x, qr/a42b.*x2y/s), 'coming back shows what was there');
is(info('first')->{secs}, 900, 'and keeps the settings');
print { $x->{in} } "echo [\$FOO]\n";
ok(sees($x, qr/\[kept\]/), 'in the same shell');
my $y = window('first', 0, 1);
ok(sees($y, qr/\[kept\]/), 'a second window takes over');
ok(sees($x, qr/logout/) && do { sees($x, qr/nothing/, 1); $x->{done} }, 'and the first one ends');
shut($x);

# Closed at once, but not before the task is done.
print { $y->{in} } "sleep 2; echo finished > $dir/finished\n";
until_ok(sub { grep { $_ eq 'sleep' } @{ info('first')->{tasks} // [] } }, 'sees the running task');
shut($y);
sleep 1;
ok(info('first')->{started}, 'waits for the task after closing');
until_ok(sub { !-e "$dir/shells/first.sock" }, 'then the shell ends');
ok(-e "$dir/finished", 'and the task had finished');

$x = window('second', 0, 0);
print { $x->{in} } "sleep 2; echo no > $dir/unfinished\n";
until_ok(sub { @{ info('second')->{tasks} // [] } }, 'another task runs');
shut($x);
until_ok(sub { !-e "$dir/shells/second.sock" }, 'without waiting for tasks it ends at once', 1.9);
sleep 1.5;
ok(!-e "$dir/unfinished", 'and stops the task');

$x = window('third', 3600, 1);
print { $x->{in} } "echo r\$((40+2))y\n";    # not the prompt, which looks different on every machine
ok(sees($x, qr/r42y/), 'a third shell');
my $list = ask(do => 'shells')->{result};
is_deeply([map { $_->{id} } @$list], ['third'], 'lists the kept shells');
ok(ask(do => 'end_shell', shell => 'third')->{result}{was}, 'ends one on request');
ok(sees($x, qr/logout/), 'and its window says so');
shut($x);
is_deeply(ask(do => 'shells')->{result}, [], 'it is off the list');
like(ask(do => 'end_shell', shell => '../x')->{error}, qr/isn't a shell's ID/, 'refuses a bad shell ID');

$x = window('fourth', 3600, 1);
print { $x->{in} } "exit\n";
ok(sees($x, qr/logout/) && do { sees($x, qr/nothing/, 1); $x->{done} }, 'exit ends the window too');
shut($x);
ok(!-e "$dir/shells/fourth.sock", 'and leaves nothing behind');

my $buf = "a\x1eb\x1eEV:";
is(join('|', map { @$_ } map { [EasyvisorAgent::frames(\$_)]->[0] } EasyvisorAgent::window_input(\$buf)), "d|a\x1eb", 'Ctrl+^ passes through');
is($buf, "\x1eEV:", 'and half a request waits for the rest');
is(EasyvisorAgent::quiet_history("a\e[cb\e[6nc\e]11;?\ad\e[31me\e[?25hf"), "abcd\e[31me\e[?25hf", 'questions to the terminal are not replayed, colours are');

done_testing();
