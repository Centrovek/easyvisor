#!/usr/bin/perl
# Removing and rebuilding nodes on a simulated cluster (cluster.pl): a node saves
# its settings, is reinstalled, joins again over a stand-in for ssh, and puts its
# settings back. Run from the repository's top folder: prove agent/t/rebuild.t
use strict;
use warnings;
no warnings 'once';
use File::Basename qw(dirname);
use File::Temp qw(tempdir);
use MIME::Base64;
use Test::More;
use Time::HiRes qw(sleep time);

my $here = dirname(__FILE__);
for my $f ("$here/../easyvisor-agent", "$here/cluster.pl") { require($f =~ m{^/} ? $f : "./$f"); }
$ENV{SIM_WAIT} = 3;

my $D;
sub new_cluster { my (%c) = @_; $D = tempdir(CLEANUP => 1); Cluster::make_cluster($D, \%c); }
sub did { my ($n) = @_; return [map { /^\Q$n\E: (.*)/ ? $1 : () } @{ Cluster::look()->{log} }]; }
sub mkdir_p { require File::Path; File::Path::make_path(@_) }
sub ok_of { my ($n, $do, %p) = @_; my $a = Cluster::ask_node($n, $do, %p); ok($a->{ok}, "$do on $n") or diag($a->{error}); return $a->{result}; }
sub err_of { my $a = Cluster::ask_node(@_); return $a->{error} // 'no error'; }
# Wait for the task an action started; what it printed.
sub log_of {
    my ($r) = @_;
    return 'it never started' if !$r;
    my $f = "$D/tasks/$r->{upid}";
    my $until = time + 30;
    while (time < $until) { my $t = Cluster::slurp($f); return $t if ($t // '') =~ /TASK END/; sleep 0.05; }
    return 'it never ended: ' . (Cluster::slurp($f) // '');
}
sub file { my ($n, $p) = @_; return Cluster::slurp("$D/$n/root$p"); }
sub pve { return Cluster::slurp("$D/pve/$_[0]"); }

# ---- The parts that need no cluster
is(EasyvisorAgent::ports_renamed("iface eno1\nbridge-ports eno1 eno10\niface eno1.5\n", { eno1 => 'aa', eno10 => 'bb' }, { nic0 => 'aa', eno1 => 'bb' }),
    "iface nic0\nbridge-ports nic0 eno1\niface nic0.5\n", 'ports that swapped names are matched by their address');
ok(!eval { EasyvisorAgent::ports_renamed("bridge-ports eno1\n", { eno1 => 'aa' }, { eno1 => 'cc' }); 1 }, 'a port that is gone is refused');
like($@, qr/no network port eno1 \(aa\)/, 'by name');
{
    my @was;
    is(EasyvisorAgent::ports_renamed("bridge-ports eno1\niface eno2\n", { eno1 => 'aa', eno2 => 'bb' }, { nic0 => 'cc', eno2 => 'bb' }, \@was), "bridge-ports nic0\niface eno2\n", 'one new card takes over from the one that is gone');
    is_deeply(\@was, ['eno1', 'nic0'], 'and it says so');
    ok(!eval { EasyvisorAgent::ports_renamed("bridge-ports eno1\n", { eno1 => 'aa' }, { eno1 => 'cc', eno3 => 'dd' }, []); 1 }, 'with two new cards it does not guess');
    ok(!eval { EasyvisorAgent::ports_renamed("bridge-ports eno1 eno2\n", { eno1 => 'aa', eno2 => 'bb' }, { eno1 => 'cc' }, []); 1 }, 'nor with two that are gone');
}
is_deeply([EasyvisorAgent::kernel_options("BOOT_IMAGE=/x root=/dev/x ro quiet intel_iommu=on iommu=pt")], ['intel_iommu=on', 'iommu=pt'], 'only the options someone added');
is_deeply([EasyvisorAgent::kernel_options("BOOT_IMAGE=/x root=/dev/x ro quiet vmlinuz video=vesafb:ywrap,mtrr nomodeset video=HDMI-A-1:d")], ['nomodeset', 'video=HDMI-A-1:d'], "and not those of Proxmox's installer");
{
    my $facts = sub { my ($ip, %f) = @_; return EasyvisorAgent::installer_facts({ node => 'n1', ip => $ip, files => { map { ($_ => { data => encode_base64($f{$_}, '') }) } keys %f } }); };
    is_deeply($facts->('10.0.0.1', '/etc/network/interfaces' => "iface vmbr1 inet static\n\taddress 10.1.0.1/16\n\tgateway 10.1.0.254\n\nauto vmbr0\niface vmbr0 inet static\n\taddress 10.0.0.1\n\tnetmask 255.255.254.0\n\tgateway 10.0.0.254\n\niface vmbr0 inet6 static\n\taddress fd00::1/64\n\tgateway fd00::fe\n", '/etc/hosts' => "127.0.0.1 localhost\n10.0.0.1 n1.home.lan n1\n", '/etc/resolv.conf' => "search other\nnameserver 10.0.0.53\nnameserver 1.1.1.1\n"),
        { prefix => 23, gateway => '10.0.0.254', dns => '10.0.0.53', domain => 'home.lan' }, 'what the installer asks for, of the network with its address');
    is_deeply($facts->('fd00::1', '/etc/network/interfaces' => "iface vmbr0 inet static\n\taddress 10.0.0.1/24\n\tgateway 10.0.0.254\niface vmbr0 inet6 static\n\taddress fd00::1/64\n\tgateway fd00::fe\n", '/etc/hosts' => "10.0.0.1 n1\n", '/etc/resolv.conf' => "search lan\n"), { prefix => 64, gateway => 'fd00::fe', domain => 'lan' }, 'also over IPv6');
    is_deeply($facts->('10.0.0.1'), {}, 'and nothing when nothing was saved');
}
{
    local $EasyvisorAgent::NODE = 'n1';
    is(EasyvisorAgent::own_line("127.0.0.1 localhost\n10.0.0.9 n1.lan n1\n10.0.0.2 n10\n", '10.0.0.1'), "127.0.0.1 localhost\n10.0.0.1 n1.lan n1\n10.0.0.2 n10\n", "only the node's own line moves");
}
my $conf = "[global]\n\tfsid = x\n\tmon_host = 10.0.0.1 10.0.0.10 [v2:10.0.0.2:3300,v1:10.0.0.2:6789]\n\n[mon.n1]\n\tpublic_addr = 10.0.0.1\n\n[mon.n10]\n\tpublic_addr = 10.0.0.10\n";
my $less = EasyvisorAgent::forget_in_ceph_conf($conf, 'n1');
like($less, qr/mon_host = 10\.0\.0\.10 \[v2:10\.0\.0\.2:3300,v1:10\.0\.0\.2:6789\]\n/, "a monitor's address goes from ceph.conf, and only that one");
unlike($less, qr/\[mon\.n1\]/, 'and its section');
like($less, qr/\[mon\.n10\]/, "but not another node's");
my $two = "[mds.n1]\n\thost = n1\n\n[mds.files]\n\thost = n1\n\n[mds.n1-2]\n\thost = n1-2\n\n[mon.n1-2]\n\tpublic_addr = 10.0.0.12\n";
is_deeply([EasyvisorAgent::mds_of($two, 'n1')], ['files', 'n1'], "a node's metadata servers, whatever they are called");
is(EasyvisorAgent::forget_in_ceph_conf($two, 'n1') =~ s/\A\s+//r, "[mds.n1-2]\n\thost = n1-2\n\n[mon.n1-2]\n\tpublic_addr = 10.0.0.12\n", 'and nothing of a node whose name begins the same');
unlike(EasyvisorAgent::forget_in_ceph_conf($conf, 'n2') , qr/n2/, 'a node without a monitor changes nothing');

# ---- A node with everything
my $NET = "auto lo\niface lo inet loopback\niface eno1 inet manual\nauto vmbr0\niface vmbr0 inet static\n\taddress 10.0.0.1/24\n\tbridge-ports eno1\nauto eno2\niface eno2 inet static\n\taddress 10.1.0.1/24\n";
my %before = (
    'root/etc/network/interfaces' => $NET, 'root/etc/hosts' => "127.0.0.1 localhost\n10.0.0.1 n1.lan n1\n10.0.0.50 nas\n", 'root/etc/timezone' => "Europe/Berlin\n", 'root/etc/resolv.conf' => "nameserver 10.0.0.53\n",
    'root/etc/modprobe.d/vfio.conf' => "options vfio-pci ids=1\n", 'root/etc/os-release' => "VERSION_CODENAME=trixie\n",
    'root/etc/apt/sources.list.d/proxmox.sources' => "Suites: trixie\nComponents: pve-no-subscription\n", 'root/etc/apt/sources.list.d/ceph.sources' => "URIs: http://x/debian/ceph-squid\nSuites: trixie\nComponents: test\n",
    'root/etc/systemd/system/fan.service' => "[Service]\n", 'root/usr/local/bin/fan' => "#!/bin/sh\n", 'root/etc/nut/ups.conf' => "[ups]\n", 'root/etc/nut/deep/more' => "x\n",
    'root/etc/passwd' => "root:x:0:0:root:/root:/bin/bash\nevtestsim:x:1000:1000:Sim:/home/evtestsim:/bin/bash\n", 'root/etc/shadow' => "root:R:1::::::\nevtestsim:\$y\$hash:1::::::\n", 'root/etc/group' => "root:x:0:evtestsim\n",
    'root/etc/fstab' => "/dev/pve/root / ext4 defaults 0 1\nnas:/data /mnt/nas nfs defaults 0 0\nUUID=dead /mnt/old ext4 defaults 0 2\n",
    'root/etc/ssh/ssh_host_ed25519_key.pub' => "ssh-ed25519 N1OLD root\@n1\n", 'root/var/lib/ceph/mon/ceph-n1/x' => '', 'uuid' => "U-1\n", 'cmdline' => "BOOT_IMAGE=/v root=/dev/x ro quiet intel_iommu=on vmlinuz video=vesafb:ywrap,mtrr\n",
    'net/eno1/address' => "aa:01\n", 'net/eno1/device/x' => '', 'net/eno2/address' => "aa:02\n", 'net/eno2/device/x' => '', 'net/vmbr0/address' => "aa:01\n",
);
new_cluster(link1 => 1, nodes => { n1 => { ip => '10.0.0.1', files => \%before, osd => 1, tank => 1, installed => ['proxmox-ve', 'htop', 'proxmox-kernel-6.14', 'ceph-osd'] }, n2 => { ip => '10.0.0.2', files => { 'root/etc/ssh/ssh_host_ed25519_key.pub' => "ssh-ed25519 N2HOST root\@n2\n" } }, n3 => { ip => '10.0.0.3' } }, guests => [{ vmid => 105, node => 'n3', ha => 'started' }]);
mkdir "$D/pve/$_" for 'priv', 'nodes', map { ("nodes/$_", "nodes/$_/qemu-server", "nodes/$_/lxc") } qw(n1 n2 n3);
Cluster::spew("$D/pve/ceph.conf", $conf);
Cluster::spew("$D/pve/nodes/n1/qemu-server/100.conf", "name: web\nscsi0: local:100/vm-100-disk-0.qcow2,size=8G\nide2: none,media=cdrom\n");
Cluster::spew("$D/pve/nodes/n1/lxc/101.conf", "hostname: dns\nrootfs: tank:subvol-101-disk-0,size=8G\n");
Cluster::spew("$D/pve/nodes/n1/qemu-server/102.conf", "name: shared\nscsi0: nfs:102/x.qcow2\n[before]\nscsi0: nfs:102/y.qcow2\n");
Cluster::spew("$D/pve/priv/authorized_keys", "ssh-rsa OLD1 root\@n1\nssh-rsa KEY2 root\@n2\nssh-rsa ME ann\@laptop\n");
require Digest::SHA;
my $salt = 'saltsaltsaltsalt';
Cluster::spew("$D/pve/priv/known_hosts", '|1|' . encode_base64($salt, '') . '|' . encode_base64(Digest::SHA::hmac_sha1('10.0.0.1', $salt), '') . " ssh-rsa X\nn1 ssh-rsa X\nn2 ssh-rsa Y\n");

for my $bad ('etc/x', '/etc/../root', '/', '/etc/pve/priv', "/a\nb") { like(err_of('n1', 'node_save', extra => [$bad]), qr/full path|can't be saved/, 'refuses to save ' . ($bad =~ s/\n/\\n/r)); }
my $s = ok_of('n1', 'node_save', extra => ['/etc/nut/', '/etc/nowhere']);
is_deeply($s->{install}, { prefix => 24, dns => '10.0.0.53', domain => 'lan' }, 'what the installer asks for');
is_deeply($s->{links}, { 0 => '10.0.0.1', 1 => '10.1.0.1' }, 'the addresses it has in the cluster');
is_deeply([map { "$_->{name} $_->{system} @{ $_->{holds} }" } @{ $s->{disks} }], ['sda 1 storage local', 'sdb 0 storage tank', 'sdc 0 osd.1'], 'which disk the installation may erase, and what is on the others');
is_deeply([map { "$_->{vmid} @{ $_->{lost} }" } @{ $s->{guests} }], ['100 local', '101 ', '102 '], 'only a guest on the system disk is lost');
is_deeply([$s->{ceph}{osds}, $s->{ceph}{services}, $s->{ceph}{repo}], [[1], [['mon', 'n1']], 'test'], 'what Ceph runs there');
is_deeply($s->{files}{own}, ['/etc/nut/deep/more', '/etc/nut/ups.conf', '/etc/systemd/system/fan.service', '/usr/local/bin/fan'], 'own files, also from a folder');
is_deeply($s->{left}, ["/etc/nowhere isn't there"], 'and says what it could not find');
unlike(JSON::PP->new->encode($s), qr/hash/, 'no password in the answer');
is((stat("$D/pve/priv/easyvisor/node-n1.json"))[2] & 077, 0, 'only root can read what was saved');

# ---- Turned off and removed
like(err_of('n2', 'node_clear', node => 'n1'), qr/is online/, 'a node that runs is never cleaned up');
like(err_of('n2', 'node_take', node => 'n1', to => 'n3', vmids => [102]), qr/is online/, 'nor are its guests taken');
like(err_of('n2', 'node_ceph', node => 'n1', what => 'clear'), qr/is online/, 'nor its Ceph services');
like(err_of('n2', 'node_mark', node => 'n1', what => 'removed'), qr/Nothing was started/, 'steps need a start');
ok_of('n2', 'node_mark', node => 'n1', what => 'start');
ok_of('n1', 'node_save', extra => ['/etc/nut']);
rename("$D/n1/root/var/lib/ceph/mon/ceph-n1", "$D/n1/gone");
rename("$D/n1/osd/ceph-1", "$D/n1/goneosd");
{ my $c = ok_of('n1', 'node_save', extra => ['/etc/nut'])->{ceph}; is_deeply([$c->{services}, $c->{osds}], [[['mon', 'n1']], [1]], 'saving again after its Ceph services and OSDs were removed still knows them'); }
Cluster::with(sub { $_[0]{nodes}{n1}{online} = 0 });
like(err_of('n2', 'node_clear', node => 'n1'), qr/still in the cluster/, 'a node that is only off is not cleaned up');
like(err_of('n2', 'host_join', node => 'n1', address => '10.0.0.1', key => 'ssh-ed25519 NEW', password => 'x'), qr/still in the cluster/, 'and has to be removed before it can join');
my $t = ok_of('n2', 'node_take', node => 'n1', to => 'n3', vmids => [100, 101, 102]);
is_deeply([$t->{took}, scalar @{ $t->{not} }], [[102], 2], 'another node takes the guest whose disks are shared, and no other');
ok(-e "$D/pve/nodes/n3/qemu-server/102.conf" && !-e "$D/pve/nodes/n1/qemu-server/102.conf", 'by moving its settings');
Cluster::with(sub { $_[0]{nodes}{n1}{out} = 1 });
ok_of('n2', 'node_mark', node => 'n1', what => 'removed');
like(err_of('n2', 'node_clear', node => 'n1'), qr/still has guests: web, dns/, 'cleaning up never deletes guests');
my $l = ok_of('n3', 'node_saved');
is_deeply([[map { $_->{vmid} } @{ $l->{left}{n1} }], $l->{runs}{n1}{ip}, ref $l->{saved}{n1}, $l->{saved}{n1}{packages}], [[100, 101], '10.0.0.1', 'HASH', 4], 'every node knows what was saved, what is left and how far it is');

# ---- Reinstalled: another key, other port names, no second network yet
my $KEY = encode_base64('new host key', '');
my %fresh = (
    'root/etc/network/interfaces' => "auto lo\niface lo inet loopback\niface nic0 inet manual\nauto vmbr0\niface vmbr0 inet static\n\taddress 10.0.0.1/24\n\tbridge-ports nic0\n",
    'root/etc/hosts' => "127.0.0.1 localhost\n10.0.0.1 n1.lan n1\n", 'root/etc/os-release' => "VERSION_CODENAME=trixie\n", 'root/etc/apt/sources.list.d/pve-enterprise.sources' => "Suites: trixie\n", 'root/etc/fstab' => "/dev/pve/root / ext4 defaults 0 1\n",
    'root/root/.ssh/id_rsa.pub' => "ssh-rsa NEW1 root\@n1\n", 'root/etc/default/grub' => "GRUB_CMDLINE_LINUX_DEFAULT=\"quiet\"\n", 'cmdline' => "root=/dev/x ro quiet\n", 'uuid' => "U-1\n", 'root/etc/passwd' => "root:x:0:0:root:/root:/bin/bash\n",
    'pve/.members' => '{"nodename":"n1"}', 'net/nic0/address' => "aa:01\n", 'net/nic0/device/x' => '', 'net/nic1/address' => "aa:02\n", 'net/nic1/device/x' => '',
);
sub reinstall {
    my (%x) = @_;
    require File::Path;
    File::Path::remove_tree("$D/n1/$_") for qw(root net home pve);
    Cluster::put_files('n1', { %fresh, %{ delete $x{files} // {} } });
    Cluster::with(sub { my $n = $_[0]{nodes}{n1}; delete @$n{qw(tank nojoin)}; %$n = (%$n, online => 1, out => 1, hostkey => $KEY, password => q(p'a "$x), pve => '9.3.4', installed => ['proxmox-ve'], %x); $_[0]{log} = []; });
}
reinstall();
like(err_of('n2', 'host_look', address => '10.0.0.77'), qr/Nothing answers/, 'an address where nothing is');
like(err_of('n2', 'host_look', address => '-oProxyCommand=x'), qr/isn't an address/, 'an address that ssh would read as an option');
my $h = ok_of('n2', 'host_look', address => '10.0.0.1');
is($h->{fingerprint}, 'SHA256:' . Digest::SHA::sha256_base64('new host key'), "the machine's key, as ssh writes it");
my %join = (node => 'n1', address => '10.0.0.1', key => $h->{key}, password => q(p'a "$x));
like(err_of('n2', 'host_join', %join, key => 'x'), qr/isn't a machine's key/, 'refuses a bad key');
sub join_with { my (%o) = @_; return log_of(ok_of('n2', 'host_join', %join, %o)); }
like(join_with(password => 'nope'), qr/TASK ERROR: The new node refused that password/, 'a wrong password');
like(join_with(key => 'ssh-ed25519 ' . encode_base64('other', '')), qr/not the one that was shown before/, 'another machine than the one shown');
like(join_with(), qr/doesn't have the address it uses in the cluster \(10\.1\.0\.1\).*let them be put back/, 'the second network is missing');
is(pve('priv/authorized_keys'), "ssh-rsa OLD1 root\@n1\nssh-rsa KEY2 root\@n2\nssh-rsa ME ann\@laptop\n", 'until then nothing in the cluster changed');
Cluster::with(sub { $_[0]{nodes}{n1}{pve} = '8.4.1' });
like(join_with(net => 1), qr/runs Proxmox VE 9\.3\.1 and n1 has 8\.4\.1/, 'another major version');
Cluster::with(sub { $_[0]{nodes}{n1}{pve} = '9.3.4' });

my $log = join_with(net => 1);
like($log, qr/n1 is in the cluster\nTASK END/, 'with its network settings put back it joins') or diag($log);
unlike($log . join('', map { $_ // '' } map { Cluster::slurp($_) } glob "$D/tasks/*"), qr/p'a/, 'the password is in no log');
is(file('n1', '/etc/network/interfaces'), $NET =~ s/eno1/nic0/gr =~ s/eno2/nic1/gr, 'on the ports as they are called now');
is_deeply(did('n1'), ['ifreload', 'pvecm add 10.0.0.2 --use_ssh 1 --votes 1 --link0 10.0.0.1 --link1 10.1.0.1'], 'and with the addresses it had');
is(pve('priv/authorized_keys'), "ssh-rsa KEY2 root\@n2\nssh-rsa ME ann\@laptop\nssh-rsa NEW1 root\@n1\n", 'its old key made place for the new one');
is(pve('priv/known_hosts'), "n2 ssh-rsa Y\n", 'and nothing remembers the old host key, hashed or not');
is_deeply([glob "$D/n2/run/easyvisor-??????"], [], 'nothing is left of the connection');
sleep 3.2;
like(file('n1', '/etc/network/interfaces'), qr/nic1/, 'confirmed network settings stay');

# ---- Its settings
Cluster::with(sub { $_[0]{log} = [] });
ok_of('n2', 'node_mark', node => 'n1', what => 'joined');
like(err_of('n1', 'node_save', extra => []), qr/Put them back first/, 'a new installation never replaces what was saved');
like(err_of('n1', 'node_put', groups => ['x']), qr/aren't settings/, 'refuses a group it does not know');
like(err_of('n3', 'node_put', groups => ['own']), qr/Nothing was saved for n3/, 'and a node that saved nothing');
# First the updates, from its own package sources
like(err_of('n3', 'node_update'), qr/isn't being rebuilt/, 'only a node that is being rebuilt is updated this way');
# By hand: its own package sources come back, and the check says what is left
ok_of('n1', 'node_update', sources => 1);
ok(!-e "$D/n1/root/etc/apt/sources.list.d/pve-enterprise.sources" && -e "$D/n1/root/etc/apt/sources.list.d/proxmox.sources", 'its package sources come first');
Cluster::with(sub { $_[0]{nodes}{n1}{noupdate} = 1 });
like(err_of('n1', 'node_update', check => 1), qr/can't be read: E: The repository is not signed/, 'the check says what apt says');
Cluster::with(sub { my $n = $_[0]{nodes}{n1}; delete $n->{noupdate}; $n->{packages} = { 'pve-manager' => ['9.2.2', '9.3.1'] }; });
is(ok_of('n1', 'node_update', check => 1)->{waiting}, 1, 'something still waits');
Cluster::with(sub { my $n = $_[0]{nodes}{n1}; $n->{packages} = {}; $n->{half} = 1; });
is(ok_of('n1', 'node_update', check => 1)->{half}, 1, 'something is half installed');
ok(!ok_of('n2', 'node_saved')->{runs}{n1}{done}{update}, 'neither counts as updated');
Cluster::with(sub { delete $_[0]{nodes}{n1}{half} });
is(ok_of('n1', 'node_update', check => 1, look => 1)->{waiting}, 0, 'everything is installed');
ok(!ok_of('n2', 'node_saved')->{runs}{n1}{done}{update}, 'only looking notes nothing');
Cluster::spew("$D/n1/root/etc/apt/sources.list.d/mine.sources", "mine\n");
ok_of('n1', 'node_update', sources => 1);
ok(-e "$D/n1/root/etc/apt/sources.list.d/mine.sources", 'the sources come back once, so a change by hand stays');
unlink "$D/n1/root/etc/apt/sources.list.d/mine.sources" or die $!;
ok_of('n1', 'node_update', check => 1);
{ my $r = ok_of('n2', 'node_saved')->{runs}{n1}; ok($r->{done}{update} && $r->{update}{hand} && !$r->{done}{settings}, 'and the page knows'); }
Cluster::with(sub { $_[0]{nodes}{n1}{noupdate} = 1 });
like(log_of(ok_of('n1', 'node_update')), qr/TASK ERROR: The package lists can't be read/, 'package sources that do not work');
like(ok_of('n2', 'node_saved')->{runs}{n1}{update}{problem}, qr/Repositories page/, 'are reported on the page');
Cluster::with(sub { my $n = $_[0]{nodes}{n1}; delete $n->{noupdate}; $n->{packages} = { 'pve-manager' => ['9.2.2', '10.0.1'] }; });
like(log_of(ok_of('n1', 'node_update')), qr/new major version has steps/, 'another major version is not installed by itself');
mkdir_p("$D/n1/root/var/lib/ceph/mon/ceph-n1");
Cluster::with(sub { $_[0]{nodes}{n1}{packages} = { 'ceph-common' => ['19.2.3', '20.2.0'] } });
like(log_of(ok_of('n1', 'node_update')), qr/from Ceph 19 to 20/, 'nor is one of Ceph, when it runs here');
rmdir "$D/n1/root/var/lib/ceph/mon/ceph-n1" or die $!;
Cluster::with(sub { $_[0]{nodes}{n1}{packages} = { 'pve-manager' => ['9.2.2', '9.3.1'], 'ceph-common' => ['19.2.3', '20.2.0'] }; $_[0]{log} = []; });
like(log_of(ok_of('n1', 'node_update')), qr/Installing 2 packages\n.*TASK END/s, 'its updates are installed');
{ my $r = ok_of('n2', 'node_saved')->{runs}{n1}; ok($r->{done}{update} && !$r->{done}{settings} && !$r->{update}{problem} && $r->{update}{packages} == 2, 'and the page knows, without taking its settings for put back'); }
is_deeply(did('n1'), ['upgrade'], 'nothing else was done');
ok(!-e "$D/n1/root/etc/apt/sources.list.d/pve-enterprise.sources" && -e "$D/n1/root/etc/apt/sources.list.d/proxmox.sources", 'with the package sources it had');
Cluster::with(sub { $_[0]{log} = [] });
$log = log_of(ok_of('n1', 'node_put', groups => [qw(names system kernel apt users own disks ceph network)]));
like($log, qr/TASK ERROR: 1 part had a problem: Pools and mounts: Not there: \/mnt\/old \(its disk isn't there\)/, 'everything but the disk that is gone') or diag($log);
is(file('n1', '/etc/hosts'), "127.0.0.1 localhost\n10.0.0.1 n1.lan n1\n10.0.0.50 nas\n", 'hosts: only what was missing');
is(file('n1', '/etc/fstab'), "/dev/pve/root / ext4 defaults 0 1\nnas:/data /mnt/nas nfs defaults 0 0\n", 'fstab: only mounts that can work, and not the old system disk');
is(file('n1', '/etc/default/grub'), "GRUB_CMDLINE_LINUX_DEFAULT=\"quiet intel_iommu=on\"\n", 'the kernel options');
is(file('n1', '/etc/nut/deep/more'), "x\n", 'own files');
ok(!-e "$D/n1/root/etc/apt/sources.list.d/pve-enterprise.sources" && -e "$D/n1/root/etc/apt/sources.list.d/proxmox.sources", 'package sources as they were');
ok((glob "$D/n1/root/var/lib/easyvisor/before-*/etc/apt/sources.list.d/pve-enterprise.sources"), 'with what was there kept');
unlike($log, qr/doesn't count it/, 'the monitor was let in');
is(readlink("$D/n1/root/etc/ceph/ceph.conf"), "$D/pve/ceph.conf", "Ceph finds the cluster's settings");
like($log, qr/Installing htop\n/, 'packages, without kernels and Ceph');
is_deeply(did('n1'), ['timedatectl set-timezone Europe/Berlin', 'update-initramfs -u -k all', 'update-grub', 'upgrade', "useradd -m -u 1000 -d /home/evtestsim -s /bin/bash -c Sim -- evtestsim", "chpasswd evtestsim:\$y\$hash", "usermod -aG root -- evtestsim", 'import 1234567',
    'pveceph install --version squid --repository test', 'add mon n1'], 'what it ran, in order') or diag($log);
ok(!-e "$D/n1/root/etc/network/interfaces.new", 'the network was put back already');
$l = ok_of('n2', 'node_saved')->{runs}{n1};
is_deeply([scalar @{ $l->{problems} }, $l->{after}, [sort keys %{ $l->{done} }]], [1, ['restart'], [qw(joined removed settings update)]], 'the other nodes can see how it went');
{   # Proxmox says it was added, but Ceph never lets it in
    Cluster::with(sub { $_[0]{quorum} = ['n2']; $_[0]{monstuck} = 1; $_[0]{was} = $_[0]{log}; });
    like(log_of(ok_of('n1', 'node_put', groups => ['ceph'])), qr/TASK ERROR: 1 part had a problem: Ceph: The monitor n1 runs, but Ceph doesn't count it/, 'a monitor that Ceph does not count is a problem');
    Cluster::with(sub { $_[0]{monstuck} = 2; $_[0]{mons} = [grep { $_->{name} ne 'n1' } @{ $_[0]{mons} // [] }]; $_[0]{quorum} = ['n2', 'n3']; });
    my $told = log_of(ok_of('n1', 'node_put', groups => ['ceph']));
    like($told, qr/count mon\.n1 yet. Telling it to\n.*TASK END/s, 'so it is told to, by itself') or diag($told);
    Cluster::with(sub { delete $_[0]{monstuck}; $_[0]{quorum} = ['n1', 'n2']; $_[0]{log} = delete $_[0]{was}; });
}
Cluster::with(sub { $_[0]{log} = [] });
$log = log_of(ok_of('n1', 'node_put', groups => [qw(names system own network)]));
like($log, qr/As it was already\nTASK END/, 'doing it again changes nothing') or diag($log);
Cluster::spew("$D/n1/root/etc/network/interfaces", $fresh{'root/etc/network/interfaces'});
log_of(ok_of('n1', 'node_put', groups => ['network']));
like(file('n1', '/etc/network/interfaces.new'), qr/nic1/, 'network settings on a running node only wait');
unlike(file('n1', '/etc/network/interfaces'), qr/nic1/, 'for a person to apply them');

# ---- Network settings that don't work are undone, and a join that fails says why
sub start_over { Cluster::with(sub { my $n = $_[0]{nodes}{n1}; $n->{online} = 0; $n->{out} = 1; }); reinstall(@_); ok_of('n2', 'node_mark', node => 'n1', what => 'removed'); }
start_over();
{
    # The machine can't be reached with them: its address changes in the simulation as soon as they are used.
    my $a = ok_of('n2', 'host_join', %join, net => 1);
    my $until = time + 10;
    while (time < $until && (file('n1', '/etc/network/interfaces') // '') !~ /nic1/) { sleep 0.02; }
    Cluster::with(sub { $_[0]{nodes}{n1}{ip} = '10.9.9.9' });
    unlink "$D/n1/run/easyvisor-net-ok";
    my $x = log_of($a);
    SKIP: {
        skip 'the confirmation was faster than this test', 2 if $x !~ /couldn't be reached/;
        like($x, qr/goes back to the ones from the installation by itself/, 'a node that is lost with its old settings is reported');
        unlike(file('n1', '/etc/network/interfaces'), qr/nic1/, 'and has the new ones again');
    }
    Cluster::with(sub { $_[0]{nodes}{n1}{ip} = '10.0.0.1' });
}
start_over(nojoin => 1, files => { 'root/etc/network/interfaces' => $NET =~ s/eno1/nic0/gr =~ s/eno2/nic1/gr });
$log = join_with();
like($log, qr/detected the following error\(s\):\n\* no\n.*TASK ERROR: Proxmox couldn't add this node/s, "a join that fails shows Proxmox's reason") or diag($log);

# ---- Gone for good
Cluster::with(sub {
    my ($c) = @_;
    $c->{nodes}{n1}{online} = 0; $c->{log} = []; $c->{needed} = 1;
    $c->{mons} = [{ name => 'n1' }, { name => 'n2' }];
    $c->{auth} = [qw(osd.1 mgr.n1 mgr.n2 mds.files mds.n1-2 client.admin)];
    $c->{config} = [{ section => 'osd.1', name => 'osd_mclock_max_capacity_iops_ssd', mask => '' }, { section => 'osd.2', name => 'osd_mclock_max_capacity_iops_ssd' }, { section => 'global', name => 'x' }];
    $c->{tree} = [{ id => -2, type => 'host', name => 'n1', children => [1] }, { id => 1, type => 'osd', name => 'osd.1', status => 'up' }];
});
ok_of('n2', 'node_ceph', node => 'n1', what => $_) for qw(out in);
is_deeply(did('n2'), ['ceph osd out 1', 'ceph osd in 1'], 'the data of OSDs that run can be moved off them, and that can be undone');
Cluster::with(sub { $_[0]{log} = []; });
like(err_of('n2', 'node_ceph', node => 'n1', what => 'drop', ids => [1]), qr/Still running: osd\.1/, 'one that runs is never dropped');
ok_of('n2', 'node_mark', node => 'n1', what => 'start', ceph => { osds => [1] });
ok(ok_of('n2', 'node_mark', node => 'n1', what => 'osds')->{done}{osds}, 'going on without its disks is noted');
ok(ok_of('n2', 'node_mark', node => 'n1', what => 'short')->{done}{short} && !ok_of('n2', 'node_mark', node => 'n1', what => 'move')->{done}{short}, 'keeping its disks can be taken back');
Cluster::spew("$D/pve/ceph.conf", $conf . "\n[mds.files]\n\thost = n1\n");
like(err_of('n2', 'node_ceph', node => 'n1', what => 'clear', osds => 1), qr/Still running: osd\.1/, 'an OSD that runs is never removed');
Cluster::with(sub { $_[0]{tree}[1]{status} = 'down'; $_[0]{mons} = [{ name => 'n2' }] });
like(err_of('n2', 'node_ceph', node => 'n1', what => 'clear', osds => 1), qr/still needs the data on osd\.1.*3 pgs/, 'nor one whose data is needed');
is_deeply(did('n2'), ['ceph osd unset-group noout n1', 'ceph osd out 1'], 'Ceph copies that data first, and nothing else was changed');
Cluster::with(sub { delete $_[0]{needed}; $_[0]{log} = []; $_[0]{mons} = [{ name => 'n1' }, { name => 'n2' }]; });
is_deeply(ok_of('n2', 'node_ceph', node => 'n1', what => 'clear', osds => 1)->{did}, ['monitor n1', 'manager n1', 'metadata server files', 'osd.1', 'n1 in the CRUSH map'], 'only one that is off and copied elsewhere');
is_deeply(did('n2'), ['ceph mon remove n1', 'ceph auth del mgr.n1', 'ceph auth del mds.files', 'ceph osd purge 1 --yes-i-really-mean-it', 'ceph config rm osd.1 osd_mclock_max_capacity_iops_ssd', 'ceph osd unset-group noout n1', 'ceph osd crush remove n1'], 'every part of it, and nothing of another node');
unlike(pve('ceph.conf'), qr/n1\]|files/, "and its monitor is gone from Ceph's settings");
my $keep = "$D/pve/nodes/n1";
like(err_of('n2', 'node_clear', node => 'n1', saved => 1, guests => [100]), qr/still has guests: dns/, 'nor while one guest was not named');
ok(-e "$keep/qemu-server/100.conf", 'and then none of them is touched');
my $copy = ok_of('n2', 'node_clear', node => 'n1', saved => 1, guests => [100, 101])->{copy};
is(file('n2', "$copy/qemu-100.conf"), "name: web\nscsi0: local:100/vm-100-disk-0.qcow2,size=8G\nide2: none,media=cdrom\n", 'a copy of what guests had is kept');
ok(!-e $keep && !glob("$D/pve/priv/easyvisor/*-n1.json"), 'cleaning up removes its folder and what was saved');
unlike(pve('priv/authorized_keys'), qr/root\@n1/, 'and its key');
like(err_of('n2', 'node_clear', node => '../nodes/n3'), qr/isn't a node's name/, 'a name is only ever a name');

# ---- A clean rebuild: nothing comes back but the cluster, and Ceph if wanted
Cluster::with(sub { my ($c) = @_; $c->{nodes}{n1}{online} = 1; $c->{nodes}{n1}{out} = 0; $c->{log} = []; });
ok_of('n2', 'node_mark', node => 'n1', what => 'start', clean => 1, ceph => { osds => [1, 'x'], services => [['mon', 'n1'], ['mds', 'files'], ['mon', '-x'], ['rm', 'a']] });
Cluster::with(sub { my $n = $_[0]{nodes}{n1}; $n->{online} = 0; $n->{out} = 1; }); reinstall(); ok_of('n2', 'node_mark', node => 'n1', what => 'removed');
$log = join_with(net => 1);
like($log, qr/network settings|doesn't have the address/i, 'with nothing saved, the second network has to be set up by hand');
Cluster::put_files('n1', { 'root/etc/network/interfaces' => $NET =~ s/eno1/nic0/gr =~ s/eno2/nic1/gr });
$log = join_with();
like($log, qr/n1 is in the cluster\nTASK END/, 'it joins with nothing saved') or diag($log);
like(err_of('n1', 'node_put', groups => ['names']), qr/only Ceph is set up again/, 'no old setting comes back');
Cluster::with(sub { $_[0]{log} = []; $_[0]{gone} = $_[0]{tree}; $_[0]{tree} = []; });
$log = log_of(ok_of('n1', 'node_put', groups => ['ceph'], pick => ['mds.files']));
unlike($log, qr/ERROR/, 'Ceph is set up again') or diag($log);
is_deeply(did('n1'), ['pveceph install --version squid --repository no-subscription', 'add mds files'], 'with the services that were picked, and no old disks');
# OSDs that stayed, because their data had no other place
Cluster::with(sub { $_[0]{log} = []; $_[0]{noout} = { n1 => 1 }; $_[0]{tree} = delete $_[0]{gone}; $_[0]{tree}[1]{status} = 'down'; });
unlike(log_of(ok_of('n1', 'node_put', groups => ['ceph'], pick => [])), qr/PROBLEM/, 'OSDs that Ceph still has start from their disks');
is_deeply(did('n1'), ['activate', 'ceph osd unset-group noout n1'], 'and Ceph stops waiting');
Cluster::with(sub { $_[0]{log} = []; $_[0]{wiped} = 1; $_[0]{noout} = { n1 => 1 }; $_[0]{tree}[1]{status} = 'down'; });
is_deeply(ok_of('n1', 'node_ceph', node => 'n1', what => 'disks')->{osds}, [], 'the node says which OSDs have their disk in it');
like(err_of('n2', 'node_ceph', node => 'n1', what => 'disks'), qr/Only n1 itself/, 'and only for itself');
like(log_of(ok_of('n1', 'node_put', groups => ['ceph'], pick => [])), qr/No disk in this node has osd\.1\. Ceph still waits for it/, 'one whose disk is missing or erased is reported');
is_deeply(did('n1'), ['activate'], 'and Ceph goes on waiting, so that it copies nothing');
Cluster::with(sub { $_[0]{wiped} = 0; });
is_deeply(ok_of('n1', 'node_ceph', node => 'n1', what => 'disks')->{osds}, [1], 'attached again, it is found');
Cluster::with(sub { $_[0]{wiped} = 1; $_[0]{noout} = {}; });
{
    my $pg = sub { my ($state, $acting, %x) = @_; return { pgid => '1.0', state => $state, acting => $acting, %x }; };
    my $only = sub { my @g = @_; Cluster::with(sub { $_[0]{pgs} = [@g]; }); return ok_of('n2', 'node_ceph', node => 'n1', what => 'check')->{only}; };
    is($only->($pg->('active+clean', [1, 2, 3]), $pg->('active+undersized+degraded', [2, 3]), $pg->('undersized+degraded+peered', [2])), 0, 'no data is lost while another node has it');
    is($only->($pg->('active+clean', [1]), $pg->('active+undersized+degraded', [1, 2147483647])), 2, 'the only copy is noticed');
    is($only->($pg->('active+recovering+degraded', [1, 2]), $pg->('active+recovering+degraded', [1, 2, 3])), 1, 'a copy that is being completed does not count');
    is($only->($pg->('down', []), $pg->('stale+active+clean', [2]), $pg->('active+recovery_unfound+degraded', [2, 3], stat_sum => { num_objects_unfound => 1 })), 3, 'data that cannot be reached counts');
    Cluster::with(sub { $_[0]{pools} = [{ pool => 1, type => 1, min_size => 2 }]; $_[0]{pgs} = [$pg->('active+clean', [1, 2]), $pg->('active+clean', [1, 2, 3])]; });
    is_deeply(ok_of('n2', 'node_ceph', node => 'n1', what => 'check'), { only => 0, pause => 1 }, 'data that would stand still is told apart from data that would be lost');
    Cluster::with(sub { $_[0]{pools} = [{ pool => 1, type => 3, erasure_code_profile => 'p' }] });
    is($only->($pg->('active+clean', [1, 2, 3]), $pg->('active+undersized', [1, 2, 2147483647])), 1, 'split data needs all its parts');
    Cluster::with(sub { delete $_[0]{pools}; $_[0]{needed} = 1; $_[0]{pgs} = [$pg->('down', [])]; });
    like(err_of('n2', 'node_ceph', node => 'n1', what => 'drop', ids => [1], short => 1), qr/only copy of some data may be on osd\.1/, 'nothing is removed when that loses data');
    is_deeply([grep { /purge/ } @{ did('n2') }], [], 'really nothing');
    Cluster::with(sub { $_[0]{log} = []; $_[0]{pgs} = [$pg->('active+undersized+degraded', [2, 3])]; });
    ok_of('n2', 'node_ceph', node => 'n1', what => 'drop', ids => [1], short => 1);
    is(did('n2')->[0], 'ceph osd purge 1 --yes-i-really-mean-it', 'with one copy less it can go, if the person accepted that');
    Cluster::with(sub { delete @{ $_[0] }{qw(needed pgs)}; $_[0]{log} = []; });
    ok_of('n2', 'node_ceph', node => 'n1', what => 'hold');
    is_deeply(did('n2'), ['ceph osd set-group noout n1', 'ceph osd in 1'], 'disks that stay are waited for');
    ok_of('n2', 'node_ceph', node => 'n1', what => 'release') for 1, 2;
    is(scalar(@{ did('n2') }), 3, 'until that ends, which is said once');
}
Cluster::with(sub { $_[0]{log} = []; });
like(err_of('n2', 'node_ceph', node => 'n1', what => 'drop', ids => [2]), qr/aren't OSDs of n1/, "another node's OSD is never removed");
is_deeply(ok_of('n2', 'node_ceph', node => 'n1', what => 'drop', ids => [1])->{did}, ['osd.1'], 'and can be removed while the node is on');
is_deeply(did('n2'), ['ceph osd purge 1 --yes-i-really-mean-it', 'ceph config rm osd.1 osd_mclock_max_capacity_iops_ssd'], 'without touching the rest');
# A monitor that runs without being let in
{
    my $was = pve('ceph.conf');
    Cluster::spew("$D/pve/ceph.conf", "[global]\n\tfsid = x\n");
    Cluster::with(sub { $_[0]{log} = []; $_[0]{mons} = [{ name => 'n2' }]; $_[0]{quorum} = ['n2']; });
    like(err_of('n2', 'node_ceph', node => 'n1', what => 'count'), qr/address of the monitor on n1 isn't/, 'a monitor without an address is not added');
    Cluster::spew("$D/pve/ceph.conf", "[global]\n\tfsid = x\n\n[mon.n1]\n\tpublic_addr = 10.0.0.1\n\n[mon.n2]\n\tpublic_addr = 10.0.0.2\n");
    like(err_of('n2', 'node_ceph', node => 'n1', what => 'count'), qr/would stand still/, 'nor beside a single one, which would lose its majority');
    is_deeply(did('n2'), [], 'and nothing is changed');
    Cluster::with(sub { $_[0]{mons} = [{ name => 'n2' }, { name => 'n3' }]; $_[0]{quorum} = ['n2', 'n3']; });
    ok_of('n2', 'node_ceph', node => 'n1', what => 'count') for 1, 2;
    is_deeply(did('n2'), ['ceph mon add n1 10.0.0.1'], 'with a majority it is added, once');
    Cluster::with(sub { $_[0]{quorum} = ['n2', 'n3']; });
    like(err_of('n2', 'node_ceph', node => 'n1', what => 'count'), qr/can't reach it/, 'one that is in the list already has another fault');
    Cluster::spew("$D/pve/ceph.conf", $was);
}
# or no Ceph at all
Cluster::with(sub { $_[0]{log} = []; $_[0]{quorum} = ['n1', 'n2']; });
like(err_of('n2', 'node_ceph', node => 'n1', what => 'leave'), qr/runs a Ceph monitor/, 'Ceph is not left while the node runs a part of it');
Cluster::with(sub { $_[0]{quorum} = ['n2']; $_[0]{auth} = ['mgr.n2']; $_[0]{mons} = [{ name => 'n2' }]; });
ok_of('n2', 'node_ceph', node => 'n1', what => 'out');
ok_of('n2', 'node_ceph', node => 'n1', what => 'leave');
is_deeply(did('n2'), ['ceph osd out 1', 'ceph osd purge 1 --yes-i-really-mean-it', 'ceph config rm osd.1 osd_mclock_max_capacity_iops_ssd', 'ceph osd unset-group noout n1', 'ceph osd crush remove n1'], 'its data is copied elsewhere, then nothing of it is left');
done_testing();
