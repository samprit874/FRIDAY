using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;

namespace FastClickIPC
{
    class Program
    {
        [DllImport("user32.dll")]
        static extern bool SetCursorPos(int X, int Y);

        [DllImport("user32.dll")]
        static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);

        private const uint MOUSEEVENTF_LEFTDOWN = 0x02;
        private const uint MOUSEEVENTF_LEFTUP = 0x04;
        private const uint MOUSEEVENTF_RIGHTDOWN = 0x08;
        private const uint MOUSEEVENTF_RIGHTUP = 0x10;

        static void Main(string[] args)
        {
            // Optimize console I/O
            Console.SetIn(new StreamReader(Console.OpenStandardInput(), Console.InputEncoding, false, 8192));
            Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), Console.OutputEncoding, 8192) { AutoFlush = true });

            string line;
            while ((line = Console.ReadLine()) != null)
            {
                line = line.Trim();
                if (string.IsNullOrEmpty(line)) continue;

                try
                {
                    int firstSpace = line.IndexOf(' ');
                    if (firstSpace < 0) continue;
                    
                    string reqId = line.Substring(0, firstSpace);
                    string payload = line.Substring(firstSpace + 1).Trim();

                    int secondSpace = payload.IndexOf(' ');
                    if (secondSpace < 0) secondSpace = payload.Length;

                    string cmd = payload.Substring(0, secondSpace).ToUpperInvariant();
                    string[] parts = payload.Substring(secondSpace).Trim().Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);

                    if (cmd == "CLICK")
                    {
                        if (parts.Length >= 2)
                        {
                            int x = int.Parse(parts[0]);
                            int y = int.Parse(parts[1]);
                            string button = parts.Length > 2 ? parts[2].ToLowerInvariant() : "left";
                            bool isDouble = parts.Length > 3 && parts[3].ToLowerInvariant() == "true";

                            SetCursorPos(x, y);

                            uint down = button == "right" ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_LEFTDOWN;
                            uint up = button == "right" ? MOUSEEVENTF_RIGHTUP : MOUSEEVENTF_LEFTUP;

                            mouse_event(down, 0, 0, 0, 0);
                            mouse_event(up, 0, 0, 0, 0);

                            if (isDouble)
                            {
                                Thread.Sleep(50);
                                mouse_event(down, 0, 0, 0, 0);
                                mouse_event(up, 0, 0, 0, 0);
                            }

                            Console.WriteLine(string.Format("{0} OK CLICKED {1} {2}", reqId, x, y));
                        }
                        else
                        {
                            Console.WriteLine(string.Format("{0} ERR INVALID_ARGS", reqId));
                        }
                    }
                    else if (cmd == "HASH")
                    {
                        if (parts.Length >= 4)
                        {
                            int x = int.Parse(parts[0]);
                            int y = int.Parse(parts[1]);
                            int w = int.Parse(parts[2]);
                            int h = int.Parse(parts[3]);

                            if (w <= 0 || h <= 0)
                            {
                                Console.WriteLine(string.Format("{0} ERR INVALID_DIMENSIONS", reqId));
                                continue;
                            }

                            ulong hash = ComputeDHash(x, y, w, h);
                            Console.WriteLine(string.Format("{0} OK {1:X16}", reqId, hash));
                        }
                        else
                        {
                            Console.WriteLine(string.Format("{0} ERR INVALID_ARGS", reqId));
                        }
                    }
                    else if (cmd == "EXIT")
                    {
                        break;
                    }
                    else
                    {
                        Console.WriteLine(string.Format("{0} ERR UNKNOWN_CMD", reqId));
                    }
                }
                catch (Exception ex)
                {
                    Console.WriteLine(string.Format("0 ERR {0}", ex.Message.Replace('\n', ' ')));
                }
            }
        }

        static ulong ComputeDHash(int x, int y, int w, int h)
        {
            using (Bitmap bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb))
            {
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    g.CopyFromScreen(x, y, 0, 0, bmp.Size, CopyPixelOperation.SourceCopy);
                }

                // dHash is computed on a 9x8 image (72 pixels) to compare 8 pairs of adjacent pixels per row
                using (Bitmap smallBmp = new Bitmap(bmp, new Size(9, 8)))
                {
                    ulong hash = 0;
                    int bitIndex = 63;
                    
                    for (int row = 0; row < 8; row++)
                    {
                        for (int col = 0; col < 8; col++)
                        {
                            Color p1 = smallBmp.GetPixel(col, row);
                            Color p2 = smallBmp.GetPixel(col + 1, row);

                            // Grayscale luminance approximation
                            int luma1 = (p1.R * 299 + p1.G * 587 + p1.B * 114) / 1000;
                            int luma2 = (p2.R * 299 + p2.G * 587 + p2.B * 114) / 1000;

                            if (luma1 > luma2)
                            {
                                hash |= (1UL << bitIndex);
                            }
                            bitIndex--;
                        }
                    }
                    return hash;
                }
            }
        }
    }
}
