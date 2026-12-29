#!/usr/bin/perl
# Rolling upgrades on a simulated cluster (cluster.pl): the real agent runs once
# per node, as its service would, and nodes restart in the middle of it.
# Run from the repository's top folder: prove agent/t/rolling.t
use strict;
use warnings;
no warnings 'once';
use File::Basename qw(dirname);
use File::Temp qw(tempdir);
use Test::More;
use Time::HiRes qw(sleep time);

my $here = dirname(__FILE__);
for my $f ("$here/../easyvisor-agent", "$here/cluster.pl") { require($f =~ m{^/} ? $f : "./$f"); }
$ENV{SIM_WAIT} = 3;

my $KERNEL = { 'proxmox-kernel-6.17.2-1-pve-signed' => ['', '6.17.2-1'], 'pve-manager' => ['9.3.1', '9.3.2'] };
my $SMALL = { 'pve-manager' => ['9.3.1', '9.3.2'] };

# Everything a node did, in order, without the moves of guests.
sub did { return join(' ', map { /^(\w+): (.*)/ ? "$1:$2" =~ tr/ /_/r : () } @{ Cluster::look()->{log} }); }
sub state_of { return Cluster::node_file($_[0])->{state} // 'none'; }
sub note_of { my ($n, $step) = @_; return Cluster::node_file($n)->{steps}{$step}{note} // ''; }
sub until_ok {
    my ($sub, $what, $s) = @_;
    my $until = time + ($s // 25);
    while (time < $until) { Cluster::tick(); return pass($what) if $sub->(); sleep 0.03; }
    diag(map { "$_: " . JSON::PP->new->canonical->encode(Cluster::node_file($_)) . "\n" . (Cluster::slurp("$Cluster::DIR/$_/journal") // '') } sort keys %{ Cluster::look()->{nodes} });
    fail($what);
    Cluster::end_cluster();
    die "The rest needs this, so it stops here.\n";
}
sub new_cluster { my (%c) = @_; Cluster::end_cluster(); Cluster::make_cluster(tempdir(CLEANUP => 1), \%c); }
sub join_all { for my $n (@_) { my $a = Cluster::ask_node($n, 'roll_join'); $a->{ok} or diag($a->{error}); } }
sub begin {
    my ($nodes, %o) = @_;
    join_all(@$nodes);
    until_ok(sub { !grep { !-e "$Cluster::DIR/pve/easyvisor/ready-$_.json" } @$nodes }, 'every service waits for the plan');
    my $a = Cluster::ask_node($nodes->[0], 'roll_start', nodes => $nodes, restart => 1, strict => 1, pause => 0, %o);
    ok($a->{ok}, 'the run starts') or diag($a->{error});
    return $a->{result}{id};
}
sub steer { my ($n, $id, $what, @more) = @_; return Cluster::ask_node($n, 'roll_ask', run => $id, what => $what, @more); }

# ---- The parts that need no cluster
ok(EasyvisorAgent::by_version('6.8.12-9-pve', '6.14.8-2-pve') < 0, 'kernel versions sort by number');
like(EasyvisorAgent::refuse_upgrade({ 'pve-manager' => ['9.3.1', '10.0.2'] }, []), qr/from Proxmox VE 9 to 10/, 'a new major version is refused');
like(EasyvisorAgent::refuse_upgrade({}, ['proxmox-ve', 'vim']), qr/would remove proxmox-ve\./, 'removing Proxmox is refused');
is(EasyvisorAgent::refuse_upgrade($SMALL, ['libfoo1']), '', 'an ordinary upgrade is fine');
{
    my $plan = { nodes => [qw(a b c)], pause => 10 };
    my %s = (a => { state => 'done', ended => 1000 }, b => { state => 'waiting' }, c => { state => 'waiting' });
    my $turn = sub { my ($n, $now, %ask) = @_; return EasyvisorAgent::turn_of($plan, \%ask, $n, sub { $s{ $_[0] } }, $now); };
    is($turn->('b', 1599), 'time', 'the next node waits ten minutes');
    is($turn->('b', 1600), '', 'and then it is its turn');
    is($turn->('b', 1010, go => 'a'), '', 'or sooner when asked');
    is($turn->('c', 9999), 'b', 'the one after waits for it');
    is($turn->('b', 1600, pause => 1), 'pause', 'nobody starts while the run is paused');
    $plan->{pause} = undef;
    is($turn->('b', 99999), 'person', 'without a time it waits for a person');
    is($turn->('b', 1001, go => 'a'), '', 'who can say go on');
    $s{a}{nothing} = 1;
    is($turn->('b', 1001), '', 'no wait after a node that had nothing to do');
    $s{a} = { state => 'stopped' };
    is($turn->('b', 99999, go => 'a'), 'a', 'a node that stopped holds up the rest');
}

# ---- Three nodes, a new kernel, guests of every kind
new_cluster(nodes => { n1 => { packages => $KERNEL, osd => 1 }, n2 => { packages => $KERNEL, osd => 1 }, n3 => {} }, degraded => 3, guests => [
    { vmid => 100, node => 'n1', ha => 'started' }, { vmid => 101, node => 'n1' }, { vmid => 102, node => 'n1', type => 'lxc', local => 1 },
    { vmid => 103, node => 'n1', local => 1, onboot => 1 }, { vmid => 104, node => 'n1', status => 'stopped' }, { vmid => 105, node => 'n2', ha => 'started' }]);
my $c = Cluster::ask_node('n1', 'roll_check');
ok($c->{ok}, 'the check answers') or diag($c->{error});
$c = $c->{result};
is_deeply([map { join ',', sort map { $_->{vmid} } @{ $c->{$_} } } qw(byha move stay)], ['100', '101', '102,103'], 'the check says what happens to each guest');
is_deeply([@$c{qw(packages stop)}], [2, []], 'and that nothing is in the way');
ok($c->{kernel} && $c->{ceph}, 'and sees the new kernel and Ceph');
is(did(), '', 'the check changed nothing');

like(Cluster::ask_node('n1', 'roll_start', nodes => ['n1; id'])->{error}, qr/aren't nodes/, 'refuses a bad node name');
like(Cluster::ask_node('n1', 'roll_start', nodes => ['n1'], pause => 'x')->{error}, qr/number of minutes/, 'refuses a bad time');

my $id = begin([qw(n1 n2 n3)]);
like(Cluster::ask_node('n2', 'roll_start', nodes => ['n1'])->{error}, qr/running already/, 'a second run is refused');
like(Cluster::ask_node('n1', 'roll_join')->{error}, qr/running already/, 'and so is joining one');
my ($both, $offline) = (0, 0);
until_ok(sub {
    my @busy = grep { state_of($_) eq 'running' } qw(n1 n2 n3);
    $both ||= @busy > 1;
    $offline ||= grep({ !$_->{online} } values %{ Cluster::look()->{nodes} }) > 1;
    return state_of('n3') eq 'done';
}, 'the run reaches the end');
ok(!$both && !$offline, 'one node at a time');
is(did(), join(' ', (map { ("$_:maintenance_enable", "$_:upgrade", "$_:clean", "$_:ceph_osd_set-group_noout_$_", "$_:reboot", ($_ eq 'n1' ? 'n1:start_102' : ()), "$_:ceph_osd_unset-group_noout_$_", "$_:maintenance_disable") } qw(n1 n2))), 'each node did its steps in order');
my $end = Cluster::look();
is_deeply([map { $end->{guests}{$_}{node} . ' ' . $end->{guests}{$_}{status} } 100 .. 105], ['n1 running', 'n1 running', 'n1 running', 'n1 running', 'n1 stopped', 'n2 running'], 'every guest is back where it was, and as it was');
is(note_of('n3', 'check'), 'Nothing to install', 'a node without updates is left alone');
is(Cluster::slurp("$Cluster::DIR/n1/release"), '6.17.2-1-pve', 'the node runs the new kernel');
until_ok(sub { !grep { -e "$Cluster::DIR/$_/unit" } qw(n1 n2 n3) }, 'the service is gone from every node');
is_deeply([grep { $end->{nodes}{$_}{maint} } qw(n1 n2 n3)], [], 'no node is left in maintenance mode');
my $st = Cluster::ask_node('n2', 'roll_status')->{result};
is_deeply([map { $_->{state} } @{ $st->{nodes} }], [qw(done done done)], 'the last run can still be read');

# ---- Something goes wrong, the person tries again
new_cluster(nodes => { n1 => { packages => $SMALL, breaks => 2 }, n2 => { packages => $SMALL }, n3 => {} }, guests => [{ vmid => 100, node => 'n1', ha => 'started' }]);
$id = begin([qw(n1 n2)]);
until_ok(sub { state_of('n1') eq 'stopped' }, 'a failed upgrade stops the run');
like(Cluster::node_file('n1')->{why}, qr/upgrade failed: apt-get ended with exit code 100\. The task on n1/, 'and says why');
my ($task) = glob "$Cluster::DIR/tasks/UPID:n1:*:evupgrade::root\@pam:";
like(Cluster::slurp($task), qr/Unpacking pve-manager.*returned an error code.*TASK ERROR/s, 'the task has what apt said');
Cluster::tick(), sleep 0.05 for 1 .. 10;
is(state_of('n2'), 'none', 'the next node does not start');
ok(Cluster::look()->{nodes}{n1}{maint}, 'the node stays in maintenance mode, so no guest comes back to it');
like(steer('n2', 'x', 'again', node => 'n1')->{error}, qr/earlier/, 'an answer to another run is refused');
like(steer('n2', $id, 'again', node => 'n2')->{error}, qr/n2 isn't stopped/, 'only a stopped node can try again');
steer('n2', $id, 'again', node => 'n1');
until_ok(sub { Cluster::node_file('n1')->{again} && state_of('n1') eq 'stopped' }, 'it tries again, once for each time it is asked');
steer('n1', $id, 'again', node => 'n1');
until_ok(sub { state_of('n2') eq 'done' }, 'the third time works, and the run goes on to the end');
is(note_of('n1', 'restart'), 'Not needed', 'without a new kernel nothing restarts');
unlike(did(), qr/reboot/, 'really');

# ---- Skipping, and ending
new_cluster(nodes => { n1 => { packages => $SMALL, removes => ['proxmox-ve'] }, n2 => { packages => $SMALL, breaks => 1 }, n3 => { packages => $SMALL } }, guests => [{ vmid => 100, node => 'n2', ha => 'started' }, { vmid => 101, node => 'n2' }]);
$id = begin([qw(n1 n2 n3)]);
until_ok(sub { state_of('n1') eq 'stopped' }, 'an upgrade that removes Proxmox stops at the check');
unlike(did(), qr/n1:(?:upgrade|maintenance)/, 'before anything changed');
steer('n1', $id, 'skip', node => 'n1');
until_ok(sub { state_of('n1') eq 'skipped' && state_of('n2') eq 'stopped' }, 'a skipped node lets the next one start');
is(Cluster::look()->{guests}{101}{node} ne 'n2', 1, 'whose guests have moved away');
steer('n1', $id, 'end');
until_ok(sub { state_of('n2') eq 'ended' && state_of('n3') eq 'ended' }, 'ending the run ends every node');
$end = Cluster::look();
is_deeply([$end->{guests}{101}{node}, $end->{nodes}{n2}{maint}], ['n2', 0], 'and puts back what the run had changed');
unlike(did(), qr/n3:upgrade/, 'the last node was never touched');

# ---- Pausing, and waiting for a person
new_cluster(nodes => { map { $_ => { packages => $SMALL } } qw(n1 n2 n3) }, guests => [], noha => 1, notasks => 1);
$id = begin([qw(n1 n2 n3)], pause => undef);
until_ok(sub { state_of('n1') eq 'done' }, 'the first node is done, on a cluster that never used HA');
Cluster::tick(), sleep 0.05 for 1 .. 10;
is_deeply([state_of('n2'), Cluster::ask_node('n3', 'roll_status')->{result}{waits}], ['none', 'person'], 'the second waits for a person');
steer('n1', $id, 'go');
until_ok(sub { state_of('n2') eq 'done' }, 'who lets it go on');
is(state_of('n3'), 'none', 'for one node');
steer('n1', $id, 'pause');
is(Cluster::ask_node('n3', 'roll_status')->{result}{waits}, 'pause', 'a pause shows');
steer('n1', $id, 'go');
until_ok(sub { state_of('n3') eq 'done' }, 'going on ends a pause too');

# ---- Nodes that go away
new_cluster(nodes => { n1 => { packages => $KERNEL, dead => 1 }, n2 => { packages => $SMALL }, n3 => {} }, guests => []);
$id = begin([qw(n1 n2)]);
until_ok(sub { !Cluster::look()->{nodes}{n1}{online} }, 'the first node restarts');
Cluster::tick(), sleep 0.05 for 1 .. 20;
is(state_of('n2'), 'none', 'while it is gone, nothing else happens');
Cluster::with(sub { delete $_[0]{nodes}{n1}{dead} });
until_ok(sub { state_of('n2') eq 'done' }, 'when it is back, the run goes on by itself');

new_cluster(nodes => { n1 => { packages => $SMALL }, n2 => { packages => $SMALL }, n3 => {} }, guests => []);
$id = begin([qw(n1 n2)], pause => undef);
until_ok(sub { state_of('n1') eq 'done' }, 'one node is done');
Cluster::with(sub { $_[0]{nodes}{n3}{online} = 0 });
steer('n1', $id, 'go');
until_ok(sub { state_of('n2') eq 'stopped' }, 'with another node offline, the next one does not go down');
like(Cluster::node_file('n2')->{why}, qr/n3 is offline/, 'and says which');

# ---- The service is killed in the middle
new_cluster(nodes => { n1 => { packages => $SMALL }, n2 => {}, n3 => {} }, guests => [{ vmid => 100, node => 'n1', ha => 'started', stuck => 1 }]);
$id = begin(['n1']);
until_ok(sub { note_of('n1', 'away') =~ /still has to move vm:100/ }, 'waits for HA');
Cluster::stop_service('n1');
Cluster::with(sub { delete $_[0]{guests}{100}{stuck} });
Cluster::start_service('n1');
until_ok(sub { state_of('n1') eq 'done' }, 'picks up where it was');
is(did(), 'n1:maintenance_enable n1:upgrade n1:clean n1:maintenance_disable', 'without doing anything twice');

# ---- The service ends while apt runs: the upgrade goes on, and the next service waits for it
new_cluster(nodes => { n1 => { packages => $SMALL, slow => 2 }, n2 => {}, n3 => {} }, guests => []);
$id = begin(['n1']);
until_ok(sub { did() =~ /n1:upgrade/ }, 'apt runs');
Cluster::stop_service('n1');
Cluster::start_service('n1');
until_ok(sub { note_of('n1', 'upgrade') =~ /started before is still running/ }, 'a new service sees that');
until_ok(sub { state_of('n1') eq 'done' }, 'and finishes the node after it');

# ---- What must not be started
new_cluster(nodes => { n1 => { packages => $KERNEL }, n2 => {} }, guests => [{ vmid => 100, node => 'n1', ha => 'started' }]);
like(join(' ', @{ Cluster::ask_node('n1', 'roll_check')->{result}{stop} }), qr/1 of the 2 votes/, 'two nodes with HA: the check says that the other would restart too');
begin(['n1']);
until_ok(sub { state_of('n1') eq 'stopped' }, 'and the run stops there as well');
new_cluster(nodes => { n1 => { packages => $SMALL, maint => 1, tasks => [{ type => 'vzdump', id => 100 }, { type => 'vncshell' }], free => 5000 }, n2 => { packages => $SMALL, free => 500 }, n3 => {} }, guests => []);
$id = begin([qw(n1 n2)]);
until_ok(sub { state_of('n2') eq 'stopped' }, 'a full disk stops the run');
like(Cluster::node_file('n2')->{why}, qr/Only 500 MB/, 'and says so');
ok(Cluster::look()->{nodes}{n1}{maint}, 'a node that was in maintenance mode before stays in it');

# ---- What Ceph warns about, and the disk its monitors need
sub ceph_says { my (%w) = @_; Cluster::with(sub { $_[0]{cephsays} = {%w}; }); }
my $LOW = 'mon n1 is low on available space';
new_cluster(nodes => { n1 => { packages => $KERNEL, mon => 1, free => 16200 }, n2 => { packages => $KERNEL, mon => 1 }, n3 => { packages => $KERNEL, free => 15500 } }, guests => []);
my $low = sub { return join(' ', @{ Cluster::ask_node($_[0], 'roll_check')->{result}{warn} }) };
like($low->('n1'), qr/About 29% .* during the upgrade, and 31% after it\. .* at 30% or less/, 'the check says when the monitor will lack space for a while');
is($low->('n2'), '', 'and nothing when there is enough');
is($low->('n3'), '', 'or no monitor');
Cluster::with(sub { $_[0]{nodes}{n1}{free} = 15600 });
like($low->('n1'), qr/About 30% .* after the upgrade/, 'or lacks it afterwards');
Cluster::with(sub { $_[0]{nodes}{n1}{free} = 14000 });
like($low->('n1'), qr/Only 28% of the system disk is free/, 'or already does');
Cluster::with(sub { @{ $_[0]{nodes}{n1} }{qw(free more)} = (15600, '1,200 MB disk space will be freed') });
like($low->('n1'), qr/\A\z/, 'space that the upgrade frees counts too');

ceph_says(POOL_NO_REDUNDANCY => '1 pool(s) have no replicas configured');
is_deeply([map { Cluster::ask_node($_, 'roll_check')->{result}{cephsays} } qw(n1 n3)], [['1 pool(s) have no replicas configured'], []], 'the check names what Ceph warns about already');
$id = begin([qw(n1 n2)]);
until_ok(sub { note_of('n1', 'upgrade') =~ /installed/ }, 'the first node upgrades');
ceph_says(POOL_NO_REDUNDANCY => '1 pool(s) have no replicas configured', MON_DISK_LOW => $LOW);
until_ok(sub { state_of('n1') eq 'done' }, 'a warning of Ceph does not stop the run');
my $h = Cluster::node_file('n1')->{steps}{health};
is_deeply($h->{warn}, ["Ceph warns: $LOW"], 'but the new one is named');
is($h->{note}, 'Healthy, with something to look at. Ceph warned about this before too: 1 pool(s) have no replicas configured', 'and the old one is told apart');
until_ok(sub { state_of('n2') eq 'done' }, 'the next node goes on');
$h = Cluster::node_file('n2')->{steps}{health};
is_deeply([$h->{warn}, $h->{note} =~ /\ANo new problems found\. .*$LOW/ ? 1 : 0], [undef, 1], 'where the same warning is not new any more');

new_cluster(nodes => { n1 => { packages => $SMALL, mon => 1 }, n2 => { packages => $SMALL, mon => 1 }, n3 => { mon => 1 } }, guests => []);
$id = begin([qw(n1 n2)]);
until_ok(sub { note_of('n1', 'upgrade') =~ /installed/ }, 'a node with only a monitor upgrades');
ceph_says(MON_DOWN => '1/3 mons down, quorum n2,n3');
until_ok(sub { state_of('n1') eq 'stopped' }, 'a monitor that stays down stops the run');
like(Cluster::node_file('n1')->{why}, qr{lacks a monitor: 1/3 mons down}, 'and is named');
is(state_of('n2'), 'none', 'before another one goes down');

Cluster::end_cluster();
done_testing();
