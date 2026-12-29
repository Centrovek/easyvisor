package PVE::Exception;
# Stand-in, for the tests only.
use strict;
use warnings;
sub new { my ($class, $msg, %p) = @_; return bless { msg => $msg, %p }, $class; }
1;
