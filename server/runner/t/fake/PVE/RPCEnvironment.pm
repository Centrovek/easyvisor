package PVE::RPCEnvironment;
# Stand-in for Proxmox's own module, for the tests only. Not Proxmox's code: it
# behaves like it for the few calls the runner makes.
use strict;
use warnings;
use POSIX ();
my $env;
sub init { my ($class, $type, %p) = @_; die "already initialized" if $env; return $env = bless { type => $type, %p }, $class; }
sub get { return $env; }
sub setup_default_cli_env { my ($class) = @_; return $class->init('cli'); }
sub set_user { $_[0]{user} = $_[1]; }
sub get_user { return $_[0]{user}; }

# A worker in a process of its own that lets go of the connection through atfork.
sub fork_worker {
    my ($self, $type, $id, $user, $code) = @_;
    my $dir = $ENV{EV_FAKE_DIR};
    my $upid = sprintf('UPID:pve1:%08X:%08X:%08X:%s:%s:%s:', $$, 1, time, $type, $id, $user);
    my $pid = fork() // die "fork: $!";
    if (!$pid) {
        POSIX::setsid();
        $self->{atfork}->() if $self->{atfork};
        open(STDIN, '<', '/dev/null');
        open(STDOUT, '>', "$dir/task.log");
        open(STDERR, '>&', \*STDOUT);
        $code->($upid);
        open(my $f, '>', "$dir/task.done"); print $f "$upid\n"; close $f;
        POSIX::_exit(0);
    }
    waitpid($pid, 0) if $self->{type} eq 'cli';    # a command stays until its task is done
    return $upid;
}
1;
