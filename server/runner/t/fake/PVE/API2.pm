package PVE::API2;
# Stand-in, for the tests only: two nodes, and a few guests on pve1.
use strict;
use warnings;
use PVE::Exception;

my @GUESTS = ([101, 'qemu', 'home-assistant'], [102, 'lxc', 'dns'], [103, 'lxc', 'media']);
sub running { return !-e "$ENV{EV_FAKE_DIR}/stopped.$_[0]"; }
sub guest {
    my ($id, $type, $name) = @{ $_[0] };
    my $on = running($id);
    return { id => "$type/$id", type => $type, vmid => $id, name => $name, node => 'pve1', status => $on ? 'running' : 'stopped',
        maxcpu => 2, maxmem => 2 * 2**30, maxdisk => 16 * 2**30, template => 0,
        cpu => $on ? 0.04 : 0, mem => $on ? 700 * 2**20 : 0, disk => $type eq 'lxc' ? 4 * 2**30 : 0, uptime => $on ? 86400 : 0 };
}
# From a container's file, if a test made one.
sub lock_of { open(my $f, '<', "$ENV{EV_FAKE_DIR}/$_[0].conf") or return; while (<$f>) { return (lock => $1) if /^lock: (\S+)/; } return; }
my @NODES = map { { id => "node/pve$_", type => 'node', node => "pve$_", status => 'online', maxcpu => 8, cpu => 0.1, maxmem => 32 * 2**30, mem => 9 * 2**30, maxdisk => 94 * 2**30, disk => 12 * 2**30, uptime => 864000 } } (1, 2);

my %READ = (
    '/version' => sub { { version => '9.3.1', release => '9.3' } },
    '/access/domains' => sub { [{ realm => 'pam', type => 'pam', comment => 'Linux PAM' }, { realm => 'pve', type => 'pve' }] },
    '/access/permissions' => sub { { '/' => { 'VM.PowerMgmt' => 1 } } },
    '/cluster/status' => sub { [{ type => 'cluster', name => 'standin', quorate => 1, nodes => 2 }, map { { type => 'node', name => $_->{node}, online => 1 } } @NODES] },
    '/cluster/resources' => sub { [@NODES, map { guest($_) } @GUESTS] },
    '/cluster/tasks' => sub { [] },
    '/cluster/ha/status/current' => sub { [] },
    '/cluster/ha/resources' => sub { [] },
    '/storage' => sub { [] },
);

# Returns the call as Proxmox describes it, and what to run.
sub find {
    my ($method, $path) = @_;
    return { user => 'world', code => $READ{$path} } if $method eq 'GET' && $path eq '/access/domains';
    return { code => $READ{$path} } if $method eq 'GET' && $READ{$path};
    return { user => 'world', code => sub {
        my ($env, $p) = @_;
        die PVE::Exception->new("authentication failure\n", code => 401) if ($p->{password} // '') !~ /^(?:secret|PVE:\Q$p->{username}\E:ok)$/;
        return { username => $p->{username}, ticket => "PVE:$p->{username}:ok", CSRFPreventionToken => "$p->{username}:ok" };
    } } if $method eq 'POST' && $path eq '/access/ticket';
    if ($path =~ m{^/nodes/(\w+)/(qemu|lxc)/(\d+)/(.+)$}) {
        my ($node, $type, $id, $what) = ($1, $2, $3, $4);
        my ($g) = grep { $_->[0] == $id } @GUESTS;
        return { node => $node, code => sub { { name => $g->[2], hostname => $g->[2], cores => 2, memory => 2048, lock_of($id), $type eq 'lxc' ? (rootfs => "local-lvm:vm-$id-disk-0,size=8G") : () } } } if $what eq 'config';
        return { node => $node, code => sub { guest($g) } } if $what eq 'status/current';
        return { node => $node, priv => 'VM.PowerMgmt', code => sub {
            my ($env, $p) = @_;
            die PVE::Exception->new("Parameter verification failed.\n", code => 400, errors => { $_ => 'property is not defined in schema' }) for grep { $_ ne 'timeout' } keys %$p;
            return $env->fork_worker($1, $id, $env->get_user, sub {
                print "$what $id\n";
                sleep($ENV{EV_FAKE_TASK_SECS} // 2);
                my $f = "$ENV{EV_FAKE_DIR}/stopped.$id";
                if ($what =~ /start/) { unlink $f; } else { open(my $x, '>', $f); }
            }) if $what =~ m{^status/(\w+)$};
        } } if $method eq 'POST';
    }
    if ($path =~ m{^/nodes/(\w+)/tasks/(UPID:[^/]+)/status$}) {
        my ($node, $upid) = ($1, $2);
        return { node => $node, code => sub {
            my $done = -e "$ENV{EV_FAKE_DIR}/task.done" && do { open(my $f, '<', "$ENV{EV_FAKE_DIR}/task.done"); my $l = <$f>; chomp $l; $l eq $upid };
            return { upid => $upid, status => $done ? 'stopped' : 'running', $done ? (exitstatus => 'OK') : () };
        } };
    }
    return;
}
1;
