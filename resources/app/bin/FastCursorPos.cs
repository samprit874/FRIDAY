using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace FastCursorPos
{
    class Program
    {
        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [STAThread]
        static void Main(string[] args)
        {
            try { SetProcessDPIAware(); } catch { }

            try
            {
                int x = Cursor.Position.X;
                int y = Cursor.Position.Y;
                Console.WriteLine(string.Format("{0},{1}", x, y));
            }
            catch (Exception ex)
            {
                Console.WriteLine("ERROR: " + ex.Message);
                Environment.Exit(1);
            }
        }
    }
}
