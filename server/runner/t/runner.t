#!/usr/bin/perl
# Tests for the runner, against stand-ins for Proxmox's modules (t/fake).
# Run as root from the repository's top folder: prove server/runner/t
use strict;
use warnings;
use Cwd qw(abs_path);
use File::Basename qw(dirname);
use File::Temp qw(tempdir);
use IO::Socket::UNIX;
use POSIX ();
use JSON::PP;
use Test::More;
use Time::HiRes qw(sleep time);

plan skip_all => 'needs root' if $> != 0;
my $here = dirname(abs_path(__FILE__));
my $dir = tempdir(CLEANUP => 1);
my $path = "$dir/runner.sock";
$ENV{EV_FAKE_DIR} = $dir;
$ENV{EV_FAKE_TASK_SECS} = 2;
my $group = getgrgid(0);
# The agent's own code, with a stand-in for pct and the containers' folder.
my $here_node = (POSIX::uname())[1] =~ s/\..*//r;
sub put { my ($name, $text, $mode) = @_; open(my $f, '>', "$dir/$name") or die $!; print $f $text; close $f; chmod($mode // 0644, "$dir/$name"); }
my $code = do { open(my $f, '<', "$here/../../../agent/easyvisor-agent") or die $!; local $/; <$f> };
$code =~ s{'/etc/pve/local/lxc'}{'$dir'} or die;
$code =~ s{'/usr/sbin/pct'}{'$dir/pct'} or die;
put('easyvisor-agent', $code, 0755);
put('pct', "#!/bin/sh\necho \"\$@ HOME=\$HOME\" >> $dir/ran\n[ \$1 = unlock ] && sed -i '/^lock:/d' $dir/\$2.conf\necho done\n", 0755);
$ENV{PERL5LIB} = "$here/fake";    # for what the agent's code starts itself
$ENV{EASYVISOR_AGENT} = "$dir/easyvisor-agent";
my $pid = fork() // die;
if (!$pid) {
    open(STDERR, '>', "$dir/log");
    exec($^X, "-I$here/fake", "$here/../easyvisor-runner", $path, $group) or die;
}
END { my $st = $?; kill('TERM', $pid) if $pid; $? = $st; }
for (1 .. 50) { last if -S $path; sleep 0.1; }
ok(-S $path, 'listens') or BAIL_OUT(do { open(my $f, '<', "$dir/log"); local $/; <$f> });
is((stat $path)[2] & 0777, 0660, 'only root and its group can open the socket');

sub raw {
    my ($text) = @_;
    my $s = IO::Socket::UNIX->new(Peer => $path) or die "connect: $!";
    print $s $text;
    local $/;
    my $out = <$s>;
    unlike($out, qr/"status":"\d+"[,}]/, 'the status is a number') if defined $out && $out =~ /"status":"\d/;
    return defined $out ? decode_json($out) : undef;
}
my %ROOT = (ticket => 'PVE:root@pam:ok', token => 'root@pam:ok');
sub ask { my ($method, $p, %o) = @_; return raw(encode_json({ method => $method, path => $p, ip => '192.0.2.9', params => {}, %o }) . "\n"); }

# Signing in, and reading.
is(ask(GET => '/access/domains')->{status}, 200, 'the realms need no login');
is(ask(GET => '/cluster/resources')->{status}, 401, 'anything else does');
is(ask(GET => '/cluster/resources', ticket => 'PVE:root@pam:forged')->{status}, 401, 'refuses a bad ticket');
is(ask(GET => '/cluster/resources', ticket => 'PVE:!tfa!x:ok')->{status}, 401, 'refuses a login without its second factor');
is(ask(GET => '/cluster/resources', ticket => 'PVE:disabled@pve:ok')->{status}, 401, 'refuses a disabled user');
my $in = ask(POST => '/access/ticket', params => { username => 'root@pam', password => 'secret' });
is($in->{body}{data}{ticket}, 'PVE:root@pam:ok', 'signs in');
is(ask(POST => '/access/ticket', params => { username => 'root@pam', password => 'wrong' })->{status}, 401, 'a wrong password');
is(scalar(grep { $_->{type} eq 'lxc' } @{ ask(GET => '/cluster/resources', %ROOT)->{body}{data} }), 2, 'lists the guests');

# What isn't on the list never gets to Proxmox's code.
for my $c ([DELETE => '/nodes/pve1/lxc/102'], [POST => '/nodes/pve1/lxc/102/config'], [GET => '/nodes/pve1/lxc/102/vncwebsocket'],
    [GET => '/nodes/pve1/lxc/102/../../../version'], [GET => "/version\n"], [GET => '/nodes/pve1/lxc/102/status/current/x'], [PUT => '/version'], ['get' => '/version']) {
    my $r = ask(@$c, %ROOT);
    ok($r->{unlisted} && !exists $r->{status}, "not listed: $c->[0] " . ($c->[1] =~ s/\n/\\n/r));
}
is(ask(GET => '/nodes/pve2/lxc/201/config', %ROOT)->{elsewhere}, 'pve2', 'says when it belongs to another node');

# Changes.
my $stop = '/nodes/pve1/lxc/102/status/stop';
is(ask(POST => $stop, ticket => $ROOT{ticket})->{status}, 401, 'refuses a change without the write token');
is(ask(POST => $stop, ticket => $ROOT{ticket}, token => '')->{status}, 401, 'refuses an empty write token');
is(ask(POST => $stop, ticket => $ROOT{ticket}, token => 'viewer@pve:ok')->{status}, 401, "refuses someone else's write token");
my $no = ask(POST => $stop, ticket => 'PVE:viewer@pve:ok', token => 'viewer@pve:ok');
is($no->{status}, 403, 'refuses a user without the permission');
like($no->{body}{message}, qr/VM\.PowerMgmt/, "with Proxmox's reason");
my $bad = ask(POST => $stop, %ROOT, params => { wrong => '1' });
is_deeply([$bad->{status}, [keys %{ $bad->{body}{errors} }]], [400, ['wrong']], 'passes on what is wrong with a value');
ok(!-e "$dir/task.log", 'nothing ran for any refusal');

my $t = time;
my $ok = ask(POST => $stop, ticket => 'PVE:ann@pve:ok', token => 'ann@pve:ok');
like($ok->{body}{data}, qr/^UPID:pve1:.*:stop:102:ann\@pve:$/, 'starts a task under the name of who asked');
cmp_ok(time - $t, '<', 1.5, 'and answers without waiting for it');
my $task = '/nodes/pve1/tasks/' . $ok->{body}{data} . '/status';
is(ask(GET => $task, %ROOT)->{body}{data}{status}, 'running', 'the task runs');

# What Proxmox doesn't offer.
sub act { my ($do, $params, %o) = @_; return raw(encode_json({ do => $do, node => $here_node, ip => '192.0.2.9', params => $params, %ROOT, %o }) . "\n"); }
my $hello = raw(qq({"hello":true}\n))->{body};
is($hello->{node}, $here_node, 'hello names the node');
like($hello->{agent}, qr/^\d+\.\d+\.\d+$/, "and the version of the agent's code");
is(scalar(grep { /^(?:unlock|fsck)$/ } @{ $hello->{actions} }), 2, 'and what it can do');
put('102.conf', "arch: amd64\nlock: backup\n");
my %want = (vmid => '102', lock => 'backup');
is(act(unlock => \%want, ticket => undef)->{status}, 401, 'an action needs a login');
is(act(unlock => \%want, ticket => 'PVE:root@pam:forged')->{status}, 401, 'refuses a bad ticket');
is(act(unlock => \%want, token => undef)->{status}, 401, 'and a missing write token');
is(act(unlock => \%want, token => 'viewer@pve:ok')->{status}, 401, "and someone else's");
is(act(unlock => \%want, ticket => 'PVE:ann@pve:ok', token => 'ann@pve:ok')->{status}, 403, 'and anyone but root@pam');
is(act(unlock => \%want, node => 'other')->{status}, 409, 'and a request for another node');
is(act(reboot => {})->{status}, 501, 'and what is not on the list');
is(act(unlock => { vmid => '1; reboot', lock => 'backup' })->{body}{message}, "That isn't a container ID.", "and what the agent's code refuses");
ok(!-e "$dir/ran", 'nothing ran for any refusal');
is(act(unlock => \%want)->{body}{data}{was}, 'backup', 'unlocks a container');
is(do { open(my $f, '<', "$dir/ran"); local $/; <$f> }, "unlock 102 HOME=/root\n", 'with pct, once, and with a home folder');
is(act(unlock => \%want)->{body}{data}{was}, undef, 'and says when there was no lock');
like(act(fsck => { vmid => '102', disk => 'rootfs' })->{body}{data}{upid}, qr/^UPID:.*:ctfsck:102:root\@pam:$/, 'starts a filesystem check as a task');
chmod(0777, "$dir/easyvisor-agent");
is(act(unlock => \%want)->{status}, 500, 'leaves code alone that others can change');
is_deeply(raw(qq({"hello":true}\n))->{body}{actions}, [], 'and offers nothing then');
unlink("$dir/easyvisor-agent");
is_deeply([act(unlock => \%want)->{status}, raw(qq({"hello":true}\n))->{body}{agent}], [501, undef], "works without the agent's code");

# A restart of the runner while the task runs.
kill('TERM', $pid);
waitpid($pid, 0);
$pid = fork() // die;
if (!$pid) { open(STDERR, '>>', "$dir/log"); exec($^X, "-I$here/fake", "$here/../easyvisor-runner", $path, $group) or die; }
for (1 .. 50) { last if IO::Socket::UNIX->new(Peer => $path); sleep 0.1; }
sleep 2.2;
is(ask(GET => $task, %ROOT)->{body}{data}{exitstatus}, 'OK', 'the task survives a restart of the runner');
is(ask(GET => '/nodes/pve1/lxc/102/status/current', %ROOT)->{body}{data}{status}, 'stopped', 'and did its work');

# Nonsense.
is(raw("hello\n")->{status}, 400, 'refuses what is not JSON');
is(raw("[]\n")->{status}, 400, 'refuses JSON that is not a request');
is(ask(GET => '/version', %ROOT, params => { a => { b => 1 } })->{status}, 400, 'refuses nested values');
is(raw(('x' x 1_100_000) . "\n")->{status}, 400, 'refuses a request that is too large');
is(ask(GET => '/version', %ROOT)->{status}, 200, 'still answers');

my $log = do { open(my $f, '<', "$dir/log"); local $/; <$f> };
unlike($log, qr/secret|wrong/, 'no passwords or values in the journal');
like($log, qr{POST \Q$stop\E for ann\@pve from 192\.0\.2\.9: 200}, 'changes are');
done_testing();
