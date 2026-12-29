#!/usr/bin/perl
# What a rebuild takes along besides the settings, who works through it, and a
# vote from outside while a node is away, on a simulated cluster (cluster.pl).
# Run from the repository's top folder: prove agent/t/keep.t
use strict;
use warnings;
no warnings 'once';
use File::Basename qw(dirname);
use File::Temp qw(tempdir);
use MIME::Base64;
use Digest::MD5 qw(md5_hex);
use Test::More;
use Time::HiRes qw(sleep time);

my $here = dirname(__FILE__);
for my $f ("$here/../easyvisor-agent", "$here/cluster.pl") { require($f =~ m{^/} ? $f : "./$f"); }

my $D = tempdir(CLEANUP => 1);
sub ok_of { my ($n, $do, %p) = @_; my $a = Cluster::ask_node($n, $do, %p); ok($a->{ok}, "$do on $n") or diag($a->{error}); return $a->{result}; }
sub err_of { my $a = Cluster::ask_node(@_); return $a->{error} // 'no error'; }
sub log_of {
    my ($r) = @_;
    return 'it never started' if !$r;
    my $until = time + 30;
    while (time < $until) { my $t = Cluster::slurp("$D/tasks/$r->{upid}"); return $t if ($t // '') =~ /TASK END/; sleep 0.05; }
    return 'it never ended';
}
sub did { return join "\n", @{ Cluster::look()->{log} }; }

my $NAS = "$D/nas";
my $stores = [{ storage => 'nas', type => 'dir', path => $NAS, shared => 1 }, { storage => 'share', type => 'nfs', path => "$D/share" }, { storage => 'local', type => 'dir', path => "$D/local" }, { storage => 'vms', type => 'rbd' }];
my %files = (
    'root/etc/nut/ups.conf' => "[ups]\n", 'root/etc/smartmontools/run' => "as it came\n", 'root/etc/ssh/sshd_config' => "changed\n", 'root/etc/passwd' => "root:x:0:0:root:/root:/bin/bash\n",
    'root/opt/monitoring/app/main' => 'x' x 300_000, 'root/opt/monitoring/it\'s "here"' => 'y', 'root/opt/easyvisor/easyvisor-agent' => 'z', 'root/root/notes.txt' => "hello\n", 'root/root/.bash_history' => 'x', 'root/usr/local/bin/fan' => 'x', 'root/usr/local/share/icons/a' => 'x', 'root/usr/local/lib/systemd/network/50-pmx-nic0.link' => 'x', 'root/usr/local/lib/systemd/system/mine.service' => 'x',
    'root/root/.ssh/id_rsa.pub' => "ssh-rsa KEY1+/= root\@n1\n", 'net/eno1/address' => "aa:01\n", 'net/eno1/device/x' => '',
);
Cluster::make_cluster($D, { stores => $stores, nodes => { n1 => { ip => '10.0.0.1', files => \%files,
            conffiles => "P nut-server\n /etc/nut/ups.conf " . md5_hex('other') . "\n /etc/nut/upsd.conf " . md5_hex('x') . "\nP smartmontools\n /etc/smartmontools/run " . md5_hex("as it came\n") . "\nP openssh-server\n /etc/ssh/sshd_config " . md5_hex('x') . "\n" },
        n2 => { ip => '10.0.0.2' }, n3 => { ip => '10.0.0.3' }, pi => { ip => '10.0.0.60', out => 1, hostkey => 'QQQQ', password => 'raspberry', files => { 'root/root/x' => '' } } }, guests => [] });
mkdir $_ for $NAS, "$D/pve/priv", "$D/pve/nodes", map { "$D/pve/nodes/$_" } qw(n1 n2 n3);

# ---- Looking for them
{
    my $r = ok_of('n1', 'node_find');
    my %f = map { $_->{path} => $_ } @{ $r->{found} };
    is_deeply([sort keys %f], ['/etc/nut', '/opt/monitoring', '/root/notes.txt', '/usr/local/lib/systemd/system', '/usr/local/share/icons'], 'finds changed settings of packages and what someone made, but not what is saved anyway');
    is($f{'/etc/nut'}{package}, 'nut-server', 'and says whose settings they are');
    is_deeply([@{ $f{'/opt/monitoring'} }{qw(files bytes dir)}], [2, 300_001, 1], 'with their size');
    $r = ok_of('n1', 'node_find', path => '/opt/monitoring/');
    is_deeply([map { "$_->{path} $_->{dir}" } @{ $r->{list} }], ['/opt/monitoring/app 1', '/opt/monitoring/it\'s "here" 0'], 'one folder, for browsing');
    ok((grep { $_->{path} eq '/opt' } @{ ok_of('n1', 'node_find', path => '/')->{list} }), 'from the top');
    like(err_of('n1', 'node_find', path => '/etc/../root'), qr/Not a full path/, 'not outside of it');
    like(err_of('n1', 'node_find', path => '/nowhere'), qr/no folder/, 'a folder that is not there');
}

# ---- Big folders
like(err_of('n1', 'node_pack', big => [{ path => '/opt/monitoring', store => 'nas' }]), qr/Save the settings/, 'the settings come first');
is_deeply(ok_of('n1', 'node_save', extra => ['/opt/monitoring'])->{left}, ['/opt/monitoring/app/main is too big'], 'too big for the settings');
ok_of('n1', 'node_save', extra => []);
like(err_of('n1', 'node_pack', big => [{ path => '/proc', store => 'nas' }]), qr/can't be saved/, 'no system folders');
like(err_of('n1', 'node_pack', big => [{ path => '/opt', store => 'a;b' }]), qr/isn't a storage/, 'no odd storage name');
like(log_of(ok_of('n1', 'node_pack', big => [{ path => '/opt/monitoring', store => 'vms' }])), qr/can't hold files/, 'a storage without files');
Cluster::with(sub { $_[0]{nodes}{n1}{unmounted} = 1 });
like(log_of(ok_of('n1', 'node_pack', big => [{ path => '/opt/monitoring', store => 'share' }])), qr/isn't mounted/, 'a network storage that is not there is not mistaken for a folder');
like(log_of(ok_of('n1', 'node_pack', big => [{ path => '/opt/monitoring', store => 'nas' }, { path => '/root/notes.txt', store => 'local', node => 'n2' }])), qr/\nTASK END\n\z/, 'packs one onto a storage, one onto another node');
my ($f) = glob "$NAS/easyvisor/*";
ok($f && ((stat $f)[2] & 077) == 0, 'only root can read it');
like(did(), qr/n2< umask 077; mkdir -p/, 'the other over ssh');
unlike(join(' ', glob("$NAS/easyvisor/* $D/local/easyvisor/*")), qr/\.part/, 'nothing half is left');
my $big = ok_of('n2', 'node_saved')->{saved}{n1}{big};
is_deeply([map { "$_->{path} $_->{store} " . ($_->{node} // '-') } @$big], ['/opt/monitoring nas -', '/root/notes.txt local n2'], 'every node knows where they are');
is($big->[0]{bytes}, 300_001, 'and how big they are');
is(scalar @{ ok_of('n1', 'node_save', extra => [])->{big} }, 2, 'saving the settings again keeps them');
log_of(ok_of('n1', 'node_pack', big => [{ path => '/opt/monitoring', store => 'nas' }]));
is(scalar(@{ ok_of('n2', 'node_saved')->{saved}{n1}{big} }), 2, 'packing one again replaces it');
require File::Path;
File::Path::remove_tree("$D/n1/root/opt/monitoring"); unlink "$D/n1/root/root/notes.txt";
like(log_of(ok_of('n1', 'node_put', groups => ['big'])), qr{/opt/monitoring from nas.*\nTASK END\n\z}s, 'they come back');
is(Cluster::slurp("$D/n1/root/opt/monitoring/it's \"here\""), 'y', 'whatever they are called');
is(Cluster::slurp("$D/n1/root/root/notes.txt"), "hello\n", 'also from the other node');
unlink $f;
like(log_of(ok_of('n1', 'node_put', groups => ['big'])), qr{had a problem: Folders on a storage: /opt/monitoring: exit code}, 'one that is gone is a problem, not a success');

# ---- Easyvisor's own web server
{
    ok(!(grep { $_->{web} } @{ ok_of('n1', 'node_find')->{found} }), 'a node without the web server');
    my $unit = 'root/etc/systemd/system/easyvisor-web.service';
    Cluster::put_files('n1', { 'root/opt/easyvisor/easyvisor-web' => 'w' x 200_000, $unit => "[Service]\nExecStart=/opt/easyvisor/easyvisor-web -port 8011\n" });
    my ($w) = grep { $_->{web} } @{ ok_of('n1', 'node_find')->{found} };
    is($w->{path}, '/opt/easyvisor', 'the web server is found');
    is(ok_of('n1', 'node_find', weigh => '/opt/easyvisor')->{bytes}, $w->{bytes}, 'one path can be weighed');
    like(err_of('n1', 'node_find', weigh => '/nowhere'), qr/isn't on n1/, 'if it is there');
    ok_of('n1', 'node_save');
    unlink "$D/n1/root/opt/easyvisor/easyvisor-web" or die $!;
    like(log_of(ok_of('n1', 'node_put', groups => ['own'])), qr{Services: easyvisor-web\.service can't start, because /opt/easyvisor/easyvisor-web isn't there}, 'a service without its program is a problem');
    Cluster::put_files('n1', { 'root/opt/easyvisor/easyvisor-web' => 'w' });
    unlike(log_of(ok_of('n1', 'node_put', groups => ['own'])), qr/Services:/, 'and with it, it is not');
    # installed as a package, which a new installation can't fetch
    unlink "$D/n1/$unit" or die $!;
    Cluster::put_files('n1', { 'root/usr/lib/systemd/system/easyvisor-web.service' => "[Service]\nExecStart=/opt/easyvisor/easyvisor-web\n", 'root/etc/default/easyvisor' => "LISTEN=:8443\n" });
    ok_of('n1', 'node_save');
    unlink "$D/n1/root/usr/lib/systemd/system/easyvisor-web.service", "$D/n1/root/etc/default/easyvisor";
    log_of(ok_of('n1', 'node_put', groups => ['own']));
    like(Cluster::slurp("$D/n1/$unit"), qr/ExecStart/, 'the service of the package comes back too');
    is(Cluster::slurp("$D/n1/root/etc/default/easyvisor"), "LISTEN=:8443\n", 'with its settings');
    # the package makes itself again from its folder
    for my $exit (0, 1) {
        Cluster::put_files('n1', { 'root/opt/easyvisor/package/reinstall.sh' => "echo making it again\nexit $exit\n" });
        log_of(ok_of('n1', 'node_pack', big => [{ path => '/opt/easyvisor', store => 'nas' }]));
        File::Path::remove_tree("$D/n1/root/opt/easyvisor");
        my $l = log_of(ok_of('n1', 'node_put', groups => ['big']));
        like($l, qr{/opt/easyvisor from nas\n.*making it again\n}s, 'after its folder is back');
        $exit ? like($l, qr/its package couldn't be installed again/, 'a failure is said') : unlike($l, qr/package couldn't/, 'and all is well');
    }
}

# ---- Who works through it
ok_of('n2', 'node_mark', node => 'n1', what => 'start');
my %plan = (node => 'n1', what => 'plan');
like(err_of('n2', 'node_mark', %plan, by => 'x', plan => {}), qr/isn't a plan/, 'a plan says whose it is');
is(ok_of('n2', 'node_mark', %plan, by => 'browser1', plan => { on => 1, step => 'save' })->{plan}{step}, 'save', 'the cluster remembers how far it is');
like(err_of('n3', 'node_mark', %plan, by => 'browser2', plan => { on => 1 }), qr/Another window/, 'a second browser is held back');
is(ok_of('n3', 'node_mark', %plan, by => 'browser2', take => 1, plan => { on => 1 })->{plan}{by}, 'browser2', 'unless a person takes over there');
like(err_of('n2', 'node_mark', %plan, by => 'browser1', plan => { on => 1 }), qr/Another window/, 'then the first one stops');
ok_of('n3', 'node_mark', %plan, by => 'browser2', plan => { on => 0 });
ok_of('n2', 'node_mark', %plan, by => 'browser1', plan => { on => 1 });
is(ok_of('n2', 'node_mark', node => 'n1', what => 'removed')->{plan}{by}, 'browser1', 'other marks keep it');

# ---- A vote from outside
my %dev = (address => '10.0.0.60', key => 'ssh-ed25519 QQQQ', password => 'raspberry');
like(err_of('n2', 'node_vote', %dev), qr/odd number/, 'not with an odd number of nodes');
Cluster::with(sub { $_[0]{nodes}{n1}{online} = 0 });
like(err_of('n2', 'node_vote', %dev), qr/n1 is off/, 'not while a node is off');
Cluster::with(sub { $_[0]{nodes}{n1}{out} = 1; $_[0]{log} = []; });
Cluster::put_files('n2', { 'root/root/.ssh/id_rsa.pub' => "ssh-rsa KEY2+/= root\@n2\n" });
like(log_of(ok_of('n2', 'node_vote', %dev, password => 'no')), qr/refused that password/, 'a wrong password');
like(log_of(ok_of('n2', 'node_vote', %dev)), qr/apt install corosync-qnetd/, 'without the program it says what to run');
Cluster::put_files('pi', { 'path/corosync-qnetd' => "#!/bin/sh\n" }); chmod 0755, "$D/pi/path/corosync-qnetd";
like(log_of(ok_of('n2', 'node_vote', %dev)), qr/10\.0\.0\.60 votes now\nTASK END/, 'it is connected');
like(did(), qr/n3< .*corosync-qdevice.*pvecm qdevice setup 10\.0\.0\.60/s, 'after every node has the package');
is(Cluster::slurp("$D/pi/root/root/.ssh/authorized_keys"), "ssh-rsa KEY2+/= root\@n2\n", 'which signs in with its key');
like(Cluster::slurp("$D/n2/root/root/.ssh/known_hosts"), qr/^10\.0\.0\.60 ssh-ed25519 QQQQ$/m, 'to the machine that was shown');
unlike(join('', map { Cluster::slurp($_) } glob "$D/tasks/*"), qr/raspberry/, 'the password is in no log');
like(err_of('n2', 'node_vote', %dev), qr/already/, 'only one');
like(log_of(ok_of('n2', 'node_vote', remove => 1)), qr/\ATASK END/, 'and removed again');
is(Cluster::slurp("$D/pi/root/root/.ssh/authorized_keys"), '', 'with its key');
is_deeply(ok_of('n2', 'node_vote', remove => 1), {}, 'removing what is not there is fine');

done_testing();
