#!/usr/bin/perl
# A cluster that only exists in files, for testing rolling upgrades without
# Proxmox. It is two things:
#
# - the commands the agent runs (pvesh, ha-manager, apt-get, ceph, ...), when
#   started through the links that make_cluster() creates;
# - for a test (require it): make_cluster(), which writes the files, and
#   tick(), which plays systemd: it starts each node's service, and restarts a
#   node that asked for it.
#
# Everything is in one file, sim.json, changed under a lock.
package Cluster;
use strict;
use warnings;
use Cwd ();
use Fcntl qw(:flock);
use File::Basename qw(basename dirname);
use JSON::PP;
use POSIX ();
use Time::HiRes qw(time sleep);

our $DIR = $ENV{SIM};
my $json = JSON::PP->new->utf8->canonical->allow_nonref;

sub slurp { my ($f) = @_; open(my $fh, '<', $f) or return undef; local $/; return <$fh>; }
sub spew { my ($f, $t) = @_; open(my $fh, '>', "$f.new.$$") or die "$f: $!"; print $fh $t; close $fh; rename("$f.new.$$", $f) or die $!; }

# Read the cluster, change it, and write it back.
sub with {
    my ($do) = @_;
    open(my $lock, '>', "$DIR/lock") or die $!;
    flock($lock, LOCK_EX);
    my $c = $json->decode(slurp("$DIR/sim.json"));
    my $r = $do->($c);
    spew("$DIR/sim.json", $json->encode($c));
    my $n = 0;
    my @in = grep { !$c->{nodes}{$_}{out} } sort keys %{ $c->{nodes} };    # `out`: not in the cluster
    my %l = map { ++$n; $_ => { id => $n, online => $c->{nodes}{$_}{online}, ip => $c->{nodes}{$_}{ip} // "10.0.0.$n" } } @in;
    my $up = grep { $_->{online} } values %l;
    my $m = $json->encode({ nodename => 'x', version => 1, cluster => { name => 'sim', version => 1, nodes => $n, quorate => $up > $n / 2 ? 1 : 0 }, nodelist => \%l });
    spew("$DIR/pve/.members", $m) if $m ne (slurp("$DIR/pve/.members") // '');
    my $conf = $n > 1 ? "logging {\n}\n\nnodelist {\n" . join('', map { "  node {\n    name: $_\n    nodeid: $l{$_}{id}\n    quorum_votes: 1\n    ring0_addr: $l{$_}{ip}\n" . ($c->{link1} ? "    ring1_addr: 10.1.0.$l{$_}{id}\n" : '') . "  }\n" } @in) . "}\n" . ($c->{qdevice} ? "quorum {\n  device {\n    model: net\n    net {\n      host: $c->{qdevice}\n    }\n  }\n}\n" : '') : undef;
    spew("$DIR/pve/corosync.conf", $conf) if defined $conf && $conf ne (slurp("$DIR/pve/corosync.conf") // '');
    return $r;
}

# ---- The commands

sub guest_view { my ($c, $g) = @_; return { %$g, id => "$g->{type}/$g->{vmid}", node => $g->{node}, status => $c->{nodes}{ $g->{node} }{online} ? $g->{status} : 'unknown', maxmem => 1e9 }; }

# HA does a bit of its work every time someone looks.
sub ha_step {
    my ($c) = @_;
    for my $n (sort keys %{ $c->{nodes} }) {
        my $x = $c->{nodes}{$n};
        if (exists $x->{queued}) { $x->{maint} = delete $x->{queued}; next; }
        for my $g (grep { $_->{ha} && $_->{ha} eq 'started' && !$_->{stuck} } values %{ $c->{guests} }) {
            if ($x->{maint} && $g->{node} eq $n) {
                my ($to) = grep { $_ ne $n && $c->{nodes}{$_}{online} && !$c->{nodes}{$_}{maint} } sort keys %{ $c->{nodes} };
                if ($to) { $g->{home} //= $n; $g->{node} = $to; push @{ $c->{log} }, "$g->{vmid}>$to"; return; }
            } elsif (!$x->{maint} && $x->{online} && ($g->{home} // '') eq $n) {
                $g->{node} = $n; delete $g->{home}; push @{ $c->{log} }, "$g->{vmid}>$n"; return;
            }
        }
    }
}

sub command {
    my ($cmd, @a) = @_;
    my $me = $ENV{NODE};
    my $say = sub { print $json->encode($_[0]); return 0; };
    if ($cmd eq 'timeout') { shift @a; exec @a; }
    if ($cmd eq 'apt-get' && $a[-1] eq 'dist-upgrade' && $a[0] ne '-s' && !grep({ $_ eq '--print-uris' } @a) && (my $s = look()->{nodes}{$me}{slow})) {
        with(sub { push @{ $_[0]{log} }, "$me: upgrade" });
        sleep $s;
    }
    return with(sub {
        my ($c) = @_;
        my $x = $c->{nodes}{$me};
        my $log = sub { push @{ $c->{log} }, join(' ', "$me:", @_); };
        if ($cmd eq 'pvesh') {
            my ($do, $path, @more) = @a;
            if ($path eq '/cluster/ha/status/current') {
                ha_step($c);
                my @n = grep { !$c->{noha} } sort keys %{ $c->{nodes} };
                return $say->([{ type => 'fencing', 'armed-state' => $c->{armed} // 'armed' },
                    (map { my $y = $c->{nodes}{$_}; { type => 'lrm', node => $_, status => "$_ (" . ($y->{maint} ? 'maintenance mode' : 'active') . ')', 'maintenance-requested' => $y->{maint} ? 1 : 0, 'maintenance-request-queued' => exists $y->{queued} ? 1 : 0 } } @n),
                    (map { { type => 'service', sid => ($_->{type} eq 'lxc' ? 'ct:' : 'vm:') . $_->{vmid}, node => $_->{node}, request_state => $_->{ha}, crm_state => $_->{haerror} ? 'error' : 'started' } } grep { $_->{ha} } values %{ $c->{guests} })]);
            }
            if ($path eq '/cluster/resources') {
                return $say->([map { guest_view($c, $_) } values %{ $c->{guests} }]) if "@more" =~ /--type vm/;
                return $say->([map { { type => 'node', node => $_, status => $c->{nodes}{$_}{online} ? 'online' : 'offline', maxmem => 32e9, mem => 1e9 * grep({ $a->{node} eq $_ } values %{ $c->{guests} }) } } sort keys %{ $c->{nodes} }]);
            }
            return $say->($c->{stores} // [{ storage => 'nfs', shared => 1, type => 'nfs', path => '/mnt/pve/nfs' }, { storage => 'local', shared => 0, type => 'dir', path => '/var/lib/vz' }, { storage => 'tank', shared => 0, type => 'zfspool', pool => 'tank/vm' }]) if $path eq '/storage';
            return $say->([map { { sid => ($_->{type} eq 'lxc' ? 'ct:' : 'vm:') . $_->{vmid} } } grep { $_->{ha} } values %{ $c->{guests} }]) if $path eq '/cluster/ha/resources';
            if ($path =~ m{\A/nodes/\Q$me\E/ceph/(\w+)/(\S+)\z}) { $log->("add $1 $2"); push @{ $c->{quorum} //= ['n2'] }, $2 if $1 eq 'mon' && !$c->{monstuck}; return 0; }
            if ($path eq "/nodes/$me/tasks") { my @t = @{ $x->{tasks} // [] }; shift @{ $x->{tasks} } if @t; return $say->(\@t); }
            if ($path =~ m{\A/nodes/([^/]+)/(qemu|lxc)/(\d+)/(migrate|config|status/start)\z}) {
                my ($node, $id, $what) = ($1, $3, $4);
                my $g = $c->{guests}{$id};
                return $say->({ running => 1, local_disks => $g->{local} ? [{ volid => 'local:x' }] : [], local_resources => [] }) if $do eq 'get' && $what eq 'migrate';
                return $say->({ rootfs => ($g->{local} ? 'local' : 'nfs') . ':x,size=8G' }) if $what eq 'config';
                if ($what eq 'status/start') { $g->{status} = 'running'; $log->("start $id"); return 0; }
                my %o = @more;
                if ($g->{nomove}) { print "migration aborted\n"; return 255; }
                $g->{node} = $o{'--target'};
                push @{ $c->{log} }, "$id>$g->{node}";
                return 0;
            }
        }
        if ($cmd eq 'ha-manager') { $x->{queued} = $a[2] eq 'enable' ? 1 : 0; $log->("maintenance $a[2]"); return 0; }
        if ($cmd eq 'apt-get') {
            my $p = $x->{packages} // {};
            if ($a[0] eq 'clean') { $log->('clean'); $x->{cache} = 0; return 0; }
            if (grep { $_ eq '--print-uris' } @a) { print "'http://x/a.deb' a.deb 1 SHA256:1\n" if %$p; print "Need to get ", $x->{get} // '900 MB', " of archives.\nAfter this operation, ", $x->{more} // '300 MB of additional disk space will be used', ".\n"; return 0; }
            if ($a[0] eq 'update') { if ($x->{noupdate}) { print "E: The repository is not signed.\n"; return 100; } return 0; }
            if ($a[0] eq '-s') { print "Reading package lists...\n", (map { "Inst $_ [$p->{$_}[0]] ($p->{$_}[1] Proxmox:9/stable [amd64])\n" } sort keys %$p), (map { "Remv $_ [1]\n" } @{ $x->{removes} // [] }); return 0; }
            $log->('upgrade') if !$x->{slow};
            print "Unpacking $_ ($p->{$_}[1]) ...\n" for sort keys %$p;
            if ($x->{breaks}) { $x->{breaks}--; print "E: Sub-process /usr/bin/dpkg returned an error code (1)\n"; return 100; }
            for (keys %$p) { spew("$DIR/$me/boot/vmlinuz-$1", '') if /\Aproxmox-kernel-(.+-pve)-signed\z/; }
            $x->{packages} = {};
            return 0;
        }
        if ($cmd eq 'dpkg') { print "The following packages are only half configured:\n pve-manager\n" if $a[0] eq '--audit' && $x->{half}; return 0; }
        if ($cmd eq 'df' && $a[0] =~ /size/) { print "Avail 1M-blocks\n", $x->{free} // 20000, " 50000\n"; return 0; }
        if ($cmd eq 'df') { print "Avail\n", $x->{free} // 20000, "\n"; return 0; }
        if ($cmd eq 'corosync-quorumtool') {
            my $n = keys %{ $c->{nodes} }; my $up = grep { $_->{online} } values %{ $c->{nodes} };
            print "Quorum information\n------\nQuorate:          Yes\n\nVotequorum information\n------\nExpected votes:   $n\nHighest expected: $n\nTotal votes:      $up\nQuorum:           ", int($n / 2) + 1, "\nFlags:            Quorate\n\nMembership information\n------\n    Nodeid      Votes Name\n         1          1 $me (local)\n";
            return 0;
        }
        if ($cmd eq 'ceph') {
            @a = grep { !/\A(?:--connect-timeout|20|--conf)\z|ceph\.conf\z/ } @a;
            if ($a[0] eq '--version') { print "ceph version 19.2.3 (0abc) squid (stable)\n"; return 0; }
            if ("@a[0, 1]" eq 'mon dump') { return $say->({ mons => $c->{mons} // [] }); }
            if ("@a[0, 1]" eq 'osd dump') { return $say->({ pools => $c->{pools} // [{ pool => 1, type => 1 }], crush_node_flags => { map { $_ => ['noout'] } keys %{ $c->{noout} // {} } }, osds => $c->{osds} // [map { { osd => $_, up => 1 } } 1 .. 3] }); }
            if ("@a[0, 1]" eq 'pg dump') { return $say->({ pg_ready => JSON::PP::true(), pg_stats => $c->{pgs} // [] }); }
            if ("@a[0, 1]" eq 'osd erasure-code-profile') { return $say->({ k => '2', m => '1' }); }
            if ("@a[0, 1]" eq 'osd tree') { return $say->({ nodes => $c->{tree} // [] }); }
            if ("@a[0, 1]" eq 'osd safe-to-destroy') { if ($c->{needed}) { print "Error EBUSY: OSD(s) 1 have 3 pgs\n"; return 16; } return 0; }
            if ("@a[0, 1]" eq 'node ls') { return $say->($c->{live} // {}); }
            if ("@a[0, 1]" eq 'mon add') { $log->("ceph @a"); push @{ $c->{mons} }, { name => $a[2] }; push @{ $c->{quorum} //= ['n2'] }, $a[2] if ($c->{monstuck} // 0) != 1; return 0; }
            if ($a[0] eq 'quorum_status') { return $say->({ quorum_names => $c->{quorum} // ['n2'] }); }
            if ("@a[0, 1]" eq 'auth ls') { return $say->({ auth_dump => [map { { entity => $_ } } @{ $c->{auth} // [] }] }); }
            if ("@a[0, 1]" eq 'config dump') { return $say->($c->{config} // []); }
            if ($a[1] =~ /\A(?:remove|purge|crush|out|in|del|rm)\z/) { $log->("ceph @a"); return 0; }
            if ($a[0] eq 'config') { print "30\n"; return 0; }
            my %says = map { $_ => { severity => 'HEALTH_WARN', muted => JSON::PP::false, summary => { message => $c->{cephsays}{$_}, count => 1 } } } keys %{ $c->{cephsays} // {} };
            if ($a[0] eq 'status') { my $b = $c->{degraded} // 0; $c->{degraded}-- if $b; return $say->({ health => { status => %says ? 'HEALTH_WARN' : 'HEALTH_OK', checks => \%says }, pgmap => { num_pgs => 128, pgs_by_state => [{ state_name => 'active+clean', count => 128 - $b }, $b ? { state_name => 'active+undersized+degraded', count => $b } : ()] } }); }
            if ($a[1] =~ /group/) { $log->("ceph @a"); if ($a[1] eq 'set-group') { $c->{noout}{ $a[3] } = 1; } else { delete $c->{noout}{ $a[3] }; } }
            return 0;
        }
        if ($cmd eq 'systemctl') {
            if ($a[0] eq 'list-units') { print "$_ loaded failed failed Something\n" for @{ $x->{failed} // [] }; return 0; }
            return 0 if $a[0] eq 'is-active';
            if ($a[0] eq 'is-enabled') { print "enabled\n" if $a[1] eq 'easyvisor-web.service'; return 0; }
            if ($a[0] eq 'show') { print "ActiveState=active\n"; return 0; }
            $x->{enabled} = 1 if $a[0] eq 'enable';
            $x->{enabled} = 0 if $a[0] eq 'disable';
            $x->{start} = 1 if $a[0] eq 'restart';
            if ($a[0] eq 'reboot') { $x->{reboot} = 1; $log->('reboot'); }
            return 0;
        }
        my $r = rebuild($c, $me, $x, $log, $say, $cmd, @a);
        return $r if defined $r;
        print "the simulated cluster has no $cmd @a\n";
        return 1;
    });
}

# The commands that removing and rebuilding nodes needs. /dev/sda has the system, /dev/sdb the pool "tank", /dev/sdc an OSD.
sub rebuild {
    my ($c, $me, $x, $log, $say, $cmd, @a) = @_;
    my $root = "$DIR/$me/root";
    if ($cmd eq 'pveversion') { print 'pve-manager/', $x->{pve} // '9.3.1', "/abc (running kernel: 6.14.8-2-pve)\n"; return 0; }
    if ($cmd eq 'pvesubscription') { print "status: notfound\n"; return 0; }
    if ($cmd eq 'findmnt' && $a[1] eq 'TARGET') { print $x->{unmounted} ? "/\n" : "$a[-1]\n"; return 0; }
    if ($cmd eq 'findmnt') { print "/dev/mapper/pve-root ext4\n"; return 0; }
    if ($cmd eq 'lvs') { print "  \n"; print "  ceph.block_device=/dev/ceph-x/osd-block-y,ceph.osd_fsid=y,ceph.osd_id=1,ceph.type=block\n" if !$c->{wiped}; return 0; }
    if ($cmd eq 'pvs') { print "  /dev/sda3 pve\n"; return 0; }
    if ($cmd eq 'lsblk') {
        return $say->({ blockdevices => [map { { name => $_->[0], size => 1e9, model => 'Disk', serial => "S$_->[0]", type => $_->[1] } } ['sda', 'disk'], ['sdb', 'disk'], ['sdc', 'disk'], ['sr0', 'rom']] }) if $a[0] eq '-dbJo';
        my $d = $a[-1] =~ /pve-root/ ? 'sda' : $a[-1] =~ m{/dev/(sd[a-z])} ? $1 : return 1;
        print "x part\n$d disk\n";
        return 0;
    }
    if ($cmd eq 'zpool') {
        if ($a[0] eq 'import') { $log->("import $a[-1]"); $x->{tank} = 1; return 0; }
        return 0 if !$x->{tank};
        if ($a[1] eq '-vHPL') { print "tank\t1G\n\t/dev/sdb1\t1G\n"; } elsif ($a[2] eq 'name,guid') { print "tank\t1234567\n"; } else { print "tank\n"; }
        return 0;
    }
    if ($cmd eq 'ceph-volume') { if ($a[1] eq 'list') { return $say->($x->{osd} ? { 1 => [{ devices => ['/dev/sdc'] }] } : {}); } $log->('activate'); if (!$c->{wiped}) { $_->{type} eq 'osd' and $_->{status} = 'up' for @{ $c->{tree} // [] }; } return 0; }
    if ($cmd eq 'pveceph') { my $q = <STDIN>; $log->("pveceph @a"); mkdir "$root/usr"; mkdir "$root/usr/bin"; spew("$root/usr/bin/ceph-osd", ''); return $q eq "y\n" ? 0 : 1; }
    if ($cmd eq 'apt-mark') { print "$_\n" for @{ $x->{installed} // [] }; return 0; }
    if ($cmd eq 'dpkg-query' && $a[-1] =~ /Conffiles/) { print $x->{conffiles} // ''; return 0; }
    if ($cmd eq 'dpkg-query') { print "$_:amd64\n" for @{ $x->{installed} // [] }; return 0; }
    if ($cmd eq 'ip') { my $f = slurp("$root/etc/network/interfaces") // ''; my $i = 0; print ++$i, ": x    inet $1 brd x scope global x\n" while $f =~ /address (\S+)/g; return 0; }
    if ($cmd eq 'ifreload') { $log->('ifreload'); return 0; }
    if ($cmd eq 'chpasswd') { my $l = <STDIN>; chomp $l; $log->("chpasswd $l"); return 0; }
    if ($cmd =~ /\A(?:useradd|usermod|update-initramfs|update-grub|proxmox-boot-tool|timedatectl)\z/) { $log->(join ' ', $cmd, @a); return 0; }
    if ($cmd eq 'ssh-keyscan') { my ($n) = grep { ($c->{nodes}{$_}{ip} // '') eq $a[-1] } keys %{ $c->{nodes} }; print "$a[-1] ssh-ed25519 ", $c->{nodes}{$n}{hostkey} // 'AAAA', "\n" if $n; return 0; }
    if ($cmd eq 'pvecm' && $a[0] eq 'qdevice') {
        $log->("pvecm @a");
        return 1 if $x->{noqdevice};
        if ($a[1] eq 'setup') { $c->{qdevice} = $a[2]; } else { delete $c->{qdevice}; }
        return 0;
    }
    if ($cmd eq 'pvecm') {
        # What Proxmox needs for this: the cluster's node known here, and this node's key allowed there.
        my ($pub) = (split ' ', slurp("$root/root/.ssh/id_rsa.pub"))[1];
        if ((slurp("$root/root/.ssh/known_hosts") // '') !~ /^\Q$a[1]\E ssh-/m || index(slurp("$DIR/pve/priv/authorized_keys") // '', $pub) < 0) { print "Host key verification failed.\n"; return 255; }
        if ($x->{nojoin}) { print "detected the following error(s):\n* no\n"; return 255; }
        require File::Path; File::Path::remove_tree("$DIR/$me/oldpve");
        rename("$DIR/$me/pve", "$DIR/$me/oldpve");
        delete $x->{out};
        $log->("pvecm @a");
        return 0;
    }
    return undef;
}

# The new node as ssh reaches it: only with its key, and the password that the agent gives when ssh asks.
sub ssh {
    my @a = @_;
    # Between nodes of the cluster, and to a computer that has this node's key already
    if (grep { $_ eq 'BatchMode=yes' } @a) {
        my ($ip, $do) = ($a[-2] =~ /\Aroot\@(.*)/, $a[-1]);
        my $c = look();
        my ($n) = grep { ($c->{nodes}{$_}{ip} // '') eq $ip && $c->{nodes}{$_}{online} } keys %{ $c->{nodes} };
        return 255 if !$n;
        $ENV{NODE} = $n; $ENV{HOME} = "$DIR/$n/root/root";
        with(sub { push @{ $_[0]{log} }, "$n< $do" });
        exec('/bin/sh', '-c', $do);
    }
    my ($known) = map { /\AUserKnownHostsFile=(.*)/ ? $1 : () } @a;
    my ($ip, $do) = @a[-2, -1];
    my $c = look();
    my ($n) = grep { ($c->{nodes}{$_}{ip} // '') eq $ip && $c->{nodes}{$_}{online} } keys %{ $c->{nodes} };
    if (!$n) { print STDERR "ssh: connect to host $ip port 22: No route to host\n"; return 255; }
    my $x = $c->{nodes}{$n};
    if (slurp($known) ne "$ip ssh-ed25519 " . ($x->{hostkey} // 'AAAA') . "\n") { print STDERR "Host key verification failed.\n"; return 255; }
    my $pw = `$ENV{SSH_ASKPASS} "root\@${ip} password:"`;
    chomp $pw;
    if ($pw ne $x->{password}) { print STDERR "root\@$ip: Permission denied (publickey,password).\n"; return 255; }
    delete @ENV{qw(EASYVISOR_ASKED SSH_ASKPASS)};
    $ENV{NODE} = $n; $ENV{HOME} = "$DIR/$n/root/root";
    $ENV{PATH} = "$DIR/$n/path:$ENV{PATH}";
    # What arrives there is the wrapper that make_cluster() wrote, so it works on the simulated node.
    exec('/bin/sh', '-c', $do);
}

if (!caller && basename($0) eq 'ssh') { exit ssh(@ARGV); }
if (!caller) { my $code = command(basename($0), @ARGV); exit($code > 255 ? 255 : $code); }

# ---- For tests

my %pid;
my %back;    # when a node that restarts is there again

# The files of a cluster. Each node: { packages => { name => [from, to] }, ... }; each guest: { vmid, node, type, ... }.
sub make_cluster {
    my ($dir, $c) = @_;
    $DIR = $dir;
    $ENV{SIM} = $dir;
    mkdir "$dir/$_" for '', 'pve', 'bin', 'tasks', 'lib', 'lib/PVE';
    # Proxmox's task library: like the real one on a command line, it waits for the task and passes its output on.
    spew("$dir/lib/PVE/RPCEnvironment.pm", <<'PM') if !$c->{notasks};
package PVE::RPCEnvironment;
sub setup_default_cli_env { } sub get { return bless {} }
sub fork_worker {
    my ($s, $type, $id, $user, $sub) = @_;
    my $upid = sprintf('UPID:%s:%08X:00000001:%08X:%s:%s:%s:', $ENV{NODE}, $$, time, $type, $id // '', $user);
    my $file = "$ENV{SIM}/tasks/$upid";
    my $pid = open(my $out, '-|') // die;
    if (!$pid) { open(STDERR, '>&', STDOUT); $| = 1; eval { $sub->($upid); 1 } or print "TASK ERROR: $@"; close STDOUT; require POSIX; POSIX::_exit(0); }
    open(my $log, '>', $file) or die; $log->autoflush(1);
    while (<$out>) { print $_; print $log $_; }
    print $log "TASK END\n";
    return $upid;
}
1;
PM
    $ENV{PERL5LIB} = "$dir/lib";
    my $self = Cwd::abs_path(__FILE__);
    symlink($self, "$dir/bin/$_") for qw(pvesh ha-manager apt-get dpkg ceph systemctl corosync-quorumtool timeout df ssh ssh-keyscan ssh-keygen pvecm pveversion pveceph pvesubscription findmnt lsblk pvs lvs zpool
        dpkg-query apt-mark useradd usermod chpasswd ifreload ip update-initramfs update-grub proxmox-boot-tool ceph-volume timedatectl);
    for my $n (keys %{ $c->{nodes} }) {
        $c->{nodes}{$n}{online} //= 1;
        mkdir "$dir/$n"; mkdir "$dir/$n/$_" for qw(boot run kernel osd mon);
        mkdir "$dir/$n/osd/ceph-1" if $c->{nodes}{$n}{osd};
        mkdir "$dir/$n/mon/ceph-$n" if $c->{nodes}{$n}{mon};
        spew("$dir/$n/boot/vmlinuz-6.14.8-2-pve", '');
        spew("$dir/$n/release", '6.14.8-2-pve');
        spew("$dir/$n/boot_id", "boot1\n");
        put_files($n, $c->{nodes}{$n}{files} // {});
    }
    $_->{status} //= 'running', $_->{type} //= 'qemu', $_->{name} //= "guest$_->{vmid}" for @{ $c->{guests} };
    $c->{guests} = { map { $_->{vmid} => $_ } @{ $c->{guests} } };
    $c->{log} = [];
    spew("$dir/sim.json", $json->encode($c));
    with(sub { });
    # The agent, looking at the simulated node in \$NODE instead of a real one.
    my $agent = Cwd::abs_path(dirname($self) . '/../easyvisor-agent');
    spew("$dir/agent", <<"END");
#!/usr/bin/perl
require '$agent';
package EasyvisorAgent;
my (\$d, \$n) = (\$ENV{SIM}, \$ENV{NODE});
(\$SELF, \$PVE, \$NODE, \$POLL) = ("\$d/agent", "\$d/pve", \$n, \$ENV{SIM_POLL} // 0.05);
\$PVE = "\$d/\$n/pve" if -d "\$d/\$n/pve";    # a node that isn't in the cluster has a folder of its own
(\$ROOT, \$HOME_DIR, \$PRODUCT, \$NET, \$CMDLINE) = ("\$d/\$n/root", "\$d/\$n/home", "\$d/\$n/uuid", "\$d/\$n/net", "\$d/\$n/cmdline");
(\$ROLL_RUN, \$BOOT_ID, \$BOOT_DIR, \$KERNEL_DIR, \$REBOOT_FLAG, \$OSD_DIR, \$UNIT, \$MON_DIR, \$SYSTEM) = ("\$d/\$n/run", "\$d/\$n/boot_id", "\$d/\$n/boot", "\$d/\$n/kernel", "\$d/\$n/reboot-required", "\$d/\$n/osd", "\$d/\$n/unit", "\$d/\$n/mon", \$d);
\$KERNEL = sub { open(my \$f, '<', "\$d/\$n/release"); return scalar <\$f>; };
\$IS_ROOT = sub { 1 };
\$_ = "\$d/bin/" . (split m{/})[-1] for \@BIN{ grep { !/\\A(?:tar|bash)\\z/ } keys \%BIN };
\%NET_WAIT = (undo => 3, back => 5, member => 5, lost => 0.5, osds => 3, mon => 2);
if (\$ENV{SIM_WAIT}) { \$WAIT{\$_} = \$ENV{SIM_WAIT} for qw(busy away down health settle ceph back); }
\$NODE = \$n;
exit main(\@ARGV);
END
    chmod 0755, "$dir/agent", $self;
    %pid = %back = ();
}

# Files on a simulated node, by path. Links in the folder of network ports aren't needed: a folder "device" is enough.
sub put_files {
    my ($n, $f) = @_;
    require File::Path;
    for my $p (keys %$f) { (my $d = "$DIR/$n/$p") =~ s{/[^/]+\z}{}; File::Path::make_path($d); spew("$DIR/$n/$p", $f->{$p}); }
}

sub look { return with(sub { return $_[0] }); }
sub node_file { my ($n) = @_; return $json->decode(slurp("$DIR/pve/easyvisor/node-$n.json") // '{}'); }

# Ask the agent on a node to do something, in a process of its own.
sub ask_node {
    my ($n, $do, %p) = @_;
    pipe(my $r, my $w) or die;
    my $pid = fork() // die;
    if (!$pid) {
        close $r;
        open(STDOUT, '>&', $w);
        $ENV{NODE} = $n;
        exec($^X, '-e', 'use MIME::Base64; $SIG{__WARN__}=sub{}; my ($a, $m) = @ARGV; @ARGV = ("version"); eval { local *STDOUT; open(STDOUT, ">", "/dev/null"); 1 }; open(my $f, "<", $a); local $/; my $s = <$f>; $s =~ s/exit main.*//; eval $s; die $@ if $@; print JSON::PP->new->utf8->encode(EasyvisorAgent::answer(encode_base64($m, "")));', "$DIR/agent", $json->encode({ id => 1, do => $do, %p }));
    }
    close $w;
    local $/;
    my $a = $json->decode(scalar <$r>);
    waitpid($pid, 0);
    return $a;
}

sub start_service {
    my ($n) = @_;
    my $pid = fork() // die;
    if (!$pid) { POSIX::setsid(); $ENV{NODE} = $n; open(STDOUT, '>>', "$DIR/$n/journal"); open(STDERR, '>&', \*STDOUT); exec("$DIR/agent", 'roll'); }
    $pid{$n} = $pid;
}
sub stop_service { my ($n, $sig) = @_; my $p = delete $pid{$n} or return; kill($sig // 'KILL', $p); waitpid($p, 0); }
sub running { my ($n) = @_; return $pid{$n} && waitpid($pid{$n}, POSIX::WNOHANG()) == 0; }

# Play systemd for a moment.
sub tick {
    my ($down) = @_;    # how long a restart takes
    my $c = look();
    for my $n (sort keys %{ $c->{nodes} }) {
        my $x = $c->{nodes}{$n};
        if ($x->{start}) {
            stop_service($n);
            with(sub { delete $_[0]{nodes}{$n}{start} });
            start_service($n);
        }
        if ($x->{reboot}) {
            kill('KILL', -$pid{$n}) if $pid{$n};
            stop_service($n);
            with(sub { my ($s) = @_; delete $s->{nodes}{$n}{reboot}; $s->{nodes}{$n}{online} = 0; for (values %{ $s->{guests} }) { $_->{status} = 'stopped' if $_->{node} eq $n; } });
            $back{$n} = time + ($down // 0.3);
        }
        if ($back{$n} && time >= $back{$n} && !$x->{dead}) {
            delete $back{$n};
            my ($new) = sort { EasyvisorAgent::by_version($b, $a) } map { m{/vmlinuz-(.*)} } glob "$DIR/$n/boot/vmlinuz-*";
            spew("$DIR/$n/release", $new);
            spew("$DIR/$n/boot_id", 'boot' . time . "\n");
            with(sub { my ($s) = @_; $s->{nodes}{$n}{online} = 1; for (values %{ $s->{guests} }) { $_->{status} = 'running' if $_->{node} eq $n && $_->{onboot}; } });
            start_service($n) if $x->{enabled};
        }
    }
}
sub end_cluster { stop_service($_) for keys %pid; }

1;
